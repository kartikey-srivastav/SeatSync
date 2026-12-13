package com.portal.movies.booking;

import com.portal.movies.catalog.CatalogService;
import com.portal.movies.MoviePortalApplication;
import com.portal.movies.config.CinemaTime;
import com.portal.movies.domain.*;
import com.portal.movies.repository.*;
import com.portal.movies.web.ApiException;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@Import(BookingLifecycleTest.TimeConfig.class)
class BookingLifecycleTest extends PostgresIntegrationTest {
    private static final Instant START = Instant.parse("2030-01-01T14:30:00Z");

    @TestConfiguration
    static class TimeConfig {
        @Bean @Primary Clock testClock() { return mock(Clock.class); }
    }

    @Autowired Clock clock;
    @Autowired BookingService service;
    @Autowired CatalogService catalog;
    @Autowired BookingRepository bookings;
    @Autowired AppUserRepository users;
    @Autowired MovieRepository movies;
    @Autowired MovieShowtimeRepository shows;
    @Autowired ShowSeatRepository seats;
    @Autowired JdbcTemplate jdbc;
    @Autowired TransactionTemplate transactions;
    long owner, other, show;

    @BeforeEach
    void prepare() {
        at(START.minusSeconds(600));
        owner = user();
        other = user();
        var film = movies.findAllByOrderByTitleAsc().getFirst();
        var slot = shows.saveAndFlush(new MovieShowtime(film, LocalDateTime.ofInstant(START, CinemaTime.ZONE),
                "Test cinema", UUID.randomUUID().toString().substring(0, 12)));
        show = slot.getId();
        for (int i = 1; i <= 3; i++) seats.saveAndFlush(new ShowSeat(slot, "A" + i, "A", i, BigDecimal.TEN));
    }

    private long user() {
        return users.saveAndFlush(new AppUser("Viewer", UUID.randomUUID() + "@example.test", "fixture")).getId();
    }

    private void at(Instant time) { when(clock.instant()).thenReturn(time); }

    private BookingDtos.HoldResponse hold(long user, String... labels) {
        return service.createHold(show, user, new BookingDtos.HoldRequest(List.of(labels)));
    }

    private BookingDtos.BookingView confirm(long user, String token) {
        return service.confirmHold(user, new BookingDtos.ConfirmRequest(token));
    }

    private static void conflict(Runnable attempt) {
        assertEquals(HttpStatus.CONFLICT, assertThrows(ApiException.class, attempt::run).getStatus());
    }

    private int count(String sql) { return jdbc.queryForObject(sql, Integer.class, show); }

    @Test
    void sameReceiptAfterExpiryAndShowStart() {
        String token = hold(owner, "A1", "A2").holdToken();
        var receipt = confirm(owner, token);
        assertEquals(receipt, confirm(owner, token));
        at(START.plusSeconds(86400));
        assertEquals(receipt, confirm(owner, token));
        assertEquals(List.of(receipt), service.myBookings(owner));
        conflict(() -> confirm(other, token));
        service.releaseHold(owner, token);
        assertEquals(2, count("select count(*) from show_seats where showtime_id=? and status='BOOKED'"));
    }

    @Test
    void independentApplicationRecoversCommittedReceipt() {
        var token = hold(owner, "A1").holdToken();
        var receipt = confirm(owner, token);
        try (var restarted = new SpringApplicationBuilder(MoviePortalApplication.class).run(
                "--server.port=0", "--app.demo-schedule.enabled=false",
                "--spring.datasource.url=" + POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + POSTGRES.getUsername(),
                "--spring.datasource.password=" + POSTGRES.getPassword())) {
            var freshService = restarted.getBean(BookingService.class);
            assertEquals(receipt, freshService.confirmHold(owner, new BookingDtos.ConfirmRequest(token)));
            assertEquals(List.of(receipt), freshService.myBookings(owner));
        }
    }

    @Test
    void recoveryAndReleaseAreOwnerScoped() {
        var h = hold(owner, "A2", "A1");
        assertEquals(List.of(new BookingDtos.ActiveHold(show, h.holdToken(), List.of("A1", "A2"), h.expiresAt())),
                service.activeHolds(owner));
        assertTrue(service.activeHolds(other).isEmpty());
        conflict(() -> confirm(other, h.holdToken()));
        service.releaseHold(other, h.holdToken());
        assertEquals(1, service.activeHolds(owner).size());
        service.releaseHold(owner, h.holdToken());
        service.releaseHold(owner, h.holdToken());
        assertTrue(service.activeHolds(owner).isEmpty());
        conflict(() -> confirm(owner, h.holdToken()));
        assertEquals(3, count("select count(*) from show_seats where showtime_id=? and status='AVAILABLE'"));
    }

    @Test
    void exactExpiryAllowsReclamationWithoutCleanup() {
        var h = hold(owner, "A1");
        assertEquals(START.minusSeconds(300), h.expiresAt());
        at(h.expiresAt().minusNanos(1000));
        assertEquals(1L, catalog.snapshot(show).refreshAfterMs());
        conflict(() -> hold(other, "A1"));
        assertEquals(1, service.activeHolds(owner).size());
        at(h.expiresAt());
        assertTrue(service.activeHolds(owner).isEmpty());
        assertEquals("AVAILABLE", catalog.seatsForShow(show).getFirst().status());
        assertNull(catalog.snapshot(show).refreshAfterMs());
        conflict(() -> confirm(owner, h.holdToken()));
        var replacement = hold(other, "A1");
        service.releaseHold(owner, h.holdToken());
        confirm(other, replacement.holdToken());
        conflict(() -> confirm(owner, h.holdToken()));
        conflict(() -> hold(owner, "A1"));
    }

    @Test
    void exactShowStartClosesNewOperations() {
        at(START.minusNanos(1000));
        var live = hold(owner, "A1");
        var alreadyBooked = confirm(other, hold(other, "A2").holdToken());
        at(START);
        assertTrue(live.expiresAt().isAfter(START));
        conflict(() -> hold(owner, "A3"));
        conflict(() -> confirm(owner, live.holdToken()));
        assertTrue(service.activeHolds(owner).isEmpty());
        assertEquals(List.of(alreadyBooked), service.myBookings(other));
    }

    @Test
    void incompleteGroupsCannotBeRecoveredOrConfirmed() {
        var h = hold(owner, "A1","A2");
        // Simulate a truncated live group without violating per-row state constraints.
        jdbc.update("update show_seats set hold_size=3 where hold_token=?", h.holdToken());
        assertTrue(service.activeHolds(owner).isEmpty());
        conflict(() -> confirm(owner, h.holdToken()));
        assertTrue(service.myBookings(owner).isEmpty());
    }

    @Test
    void malformedAndUnknownTokensCannotConfirm() {
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(ApiException.class, () -> confirm(owner,"invalid")).getStatus());
        conflict(() -> confirm(owner, UUID.randomUUID().toString()));
    }

    private static <T> List<T> race(List<Callable<T>> attempts) throws Exception {
        var ready = new CyclicBarrier(attempts.size());
        var pool = Executors.newFixedThreadPool(attempts.size());
        try {
            List<Future<T>> futures = new ArrayList<>();
            for (var attempt : attempts) futures.add(pool.submit(() -> {
                ready.await(10, TimeUnit.SECONDS);
                return attempt.call();
            }));
            List<T> results = new ArrayList<>();
            for (var future : futures) results.add(future.get(15, TimeUnit.SECONDS));
            return results;
        } finally { pool.shutdownNow(); }
    }

    private boolean accepted(Runnable attempt) {
        try { attempt.run(); return true; }
        catch (ApiException ex) { assertEquals(HttpStatus.CONFLICT, ex.getStatus()); return false; }
    }

    @Test
    void concurrentConfirmationRetriesCreateExactlyOneReceipt() throws Exception {
        String token = hold(owner,"A1","A2").holdToken();
        Callable<BookingDtos.BookingView> attempt = () -> confirm(owner, token);
        var receipts = race(Collections.nCopies(6, attempt));
        assertEquals(1, new HashSet<>(receipts).size());
        assertEquals(1, count("select count(*) from bookings where showtime_id=?"));
        assertEquals(2, count("select count(*) from booking_seats s join bookings b on b.id=s.booking_id where b.showtime_id=?"));
        assertEquals(2, count("select count(*) from show_seats where showtime_id=? and status='BOOKED'"));
    }

    @Test
    void overlappingGroupsHaveExactlyOneWinner() throws Exception {
        var third = user();
        List<Boolean> results = race(List.of(() -> accepted(() -> hold(owner,"A2","A1")),
                () -> accepted(() -> hold(other,"A3","A2")), () -> accepted(() -> hold(third,"A2","A3"))));
        assertEquals(1, Collections.frequency(results, true));
        assertEquals(2, count("select count(*) from show_seats where showtime_id=? and status='HELD'"));
        assertEquals(1, count("select count(distinct hold_token) from show_seats where showtime_id=?"));
    }

    @Test
    void releaseRacingConfirmationHasOneConsistentOutcome() throws Exception {
        String token = hold(owner,"A1","A2").holdToken();
        List<Boolean> result = race(List.of(() -> accepted(() -> confirm(owner, token)),
                () -> { service.releaseHold(owner, token); return true; }));
        int expected = result.getFirst() ? 1 : 0;
        assertEquals(expected, count("select count(*) from bookings where showtime_id=?"));
        assertEquals(2 * expected, count("select count(*) from show_seats where showtime_id=? and status='BOOKED'"));
        assertTrue(service.activeHolds(owner).isEmpty());
        assertEquals(result.getFirst(), accepted(() -> confirm(owner, token)));
    }

    @Test
    void expiredConfirmationCannotRacePastNewOwner() throws Exception {
        var h = hold(owner,"A1","A2");
        at(h.expiresAt());
        List<Boolean> results = race(List.of(() -> accepted(() -> confirm(owner, h.holdToken())),
                () -> accepted(() -> hold(other, "A1"))));
        assertEquals(List.of(false, true), results);
        assertTrue(service.activeHolds(owner).isEmpty());
        assertEquals(List.of("A1"), service.activeHolds(other).getFirst().seats());
    }

    @Test
    void cutoffIsCheckedAfterWaitingForSeatLocks() throws Exception {
        at(START.minusSeconds(1));
        var h = hold(owner,"A1");
        var pool = Executors.newSingleThreadExecutor();
        try {
            Future<Boolean> outcome = transactions.execute(tx -> {
                jdbc.queryForObject("select id from show_seats where showtime_id=? and seat_label='A1' for update", Long.class, show);
                Future<Boolean> attempt = pool.submit(() -> accepted(() -> confirm(owner,h.holdToken())));
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
                while (!jdbc.queryForObject("select exists(select 1 from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid)))", Boolean.class)) {
                    if (System.nanoTime() > deadline) throw new AssertionError("Confirmation did not wait on the held row");
                }
                at(START);
                return attempt;
            });
            assertFalse(outcome.get(5, TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
    }

    @Test
    void databaseRejectsDuplicateConfirmationAndInvalidInventoryState() {
        var h = hold(owner, "A1");
        confirm(owner, h.holdToken());
        assertThrows(DataAccessException.class, () -> jdbc.update("""
                insert into bookings (booking_code, user_id, showtime_id, total_amount, confirmation_token)
                select 'DUPLICATE-TEST', user_id, showtime_id, total_amount, confirmation_token
                from bookings where showtime_id=?
                """, show));
        assertThrows(DataAccessException.class, () -> jdbc.update(
                "update show_seats set status='BOOKED' where showtime_id=? and seat_label='A2'", show));
        assertEquals(1, count("select count(*) from bookings where showtime_id=?"));
    }

    @Test
    void v3UpgradePreservesBookingsAndActiveHolds() {
        String schema = "v3_upgrade";
        var config = Flyway.configure().dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .locations("classpath:db/postgresql").schemas(schema);
        config.target("3").load().migrate();
        transactions.executeWithoutResult(tx -> {
            jdbc.execute("set local search_path to v3_upgrade");
            jdbc.update("insert into app_users(display_name,email,password_hash) values ('Legacy','legacy@example.test','fixture')");
            jdbc.update("insert into bookings(booking_code,user_id,showtime_id,total_amount) values ('LEGACY',1,1,320)");
            jdbc.update("insert into booking_seats(booking_id,seat_label,price_amount) values (1,'A1',320)");
            jdbc.update("update show_seats set status='BOOKED',booking_id=1 where showtime_id=1 and seat_label='A1'");
            jdbc.update("""
                    update show_seats set status='HELD',hold_token=?,held_by_user_id=1,
                    hold_expires_at=now()+interval '5 minutes',hold_size=1 where showtime_id=1 and seat_label='A2'
                    """, UUID.randomUUID().toString());
        });
        assertEquals(1, config.target("4").load().migrate().migrationsExecuted);
        assertEquals(1, jdbc.queryForObject("""
                select count(*) from v3_upgrade.bookings b
                join v3_upgrade.booking_seats bs on bs.booking_id=b.id
                join v3_upgrade.show_seats s on s.booking_id=b.id and s.seat_label=bs.seat_label
                where b.booking_code='LEGACY' and b.confirmation_token is null and s.status='BOOKED'
                """, Integer.class));
        assertEquals(1, jdbc.queryForObject("select count(*) from v3_upgrade.show_seats where status='HELD'", Integer.class));
    }

    @Test
    void failureWritingInventoryRollsBackReceiptAndAllSeatChanges() {
        var h = hold(owner,"A1","A2");
        // The disposable database rejects a booked row only for this fixture's second seat.
        jdbc.execute("alter table show_seats add constraint test_reject_booked check (showtime_id <> "
                + show + " or seat_label <> 'A2' or status <> 'BOOKED')");
        try {
            assertThrows(DataAccessException.class, () -> confirm(owner, h.holdToken()));
            assertEquals(0, count("select count(*) from bookings where showtime_id=?"));
            assertEquals(2, count("select count(*) from show_seats where showtime_id=? and status='HELD'"));
            assertEquals(1, service.activeHolds(owner).size());
        } finally { jdbc.execute("alter table show_seats drop constraint test_reject_booked"); }
        var receipt = confirm(owner,h.holdToken());
        assertEquals(receipt, confirm(owner,h.holdToken()));
    }
}
