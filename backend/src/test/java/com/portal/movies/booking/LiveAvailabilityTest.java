package com.portal.movies.booking;

import com.portal.movies.MoviePortalApplication;
import com.portal.movies.web.ApiException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import com.portal.movies.domain.AppUser;
import com.portal.movies.repository.AppUserRepository;
import com.portal.movies.repository.MovieShowtimeRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "app.demo-schedule.enabled=true")
class LiveAvailabilityTest extends PostgresIntegrationTest {
    @Container static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);

    @DynamicPropertySource
    static void broker(DynamicPropertyRegistry properties) {
        properties.add("spring.data.redis.host", REDIS::getHost);
        properties.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
    }

    @Autowired BookingService booking;
    @Autowired TransactionTemplate transaction;
    @Autowired AppUserRepository users;
    @Autowired MovieShowtimeRepository shows;
    @Autowired Environment env;
    @Autowired ObjectMapper json;
    @MockitoSpyBean StringRedisTemplate redis;

    @Test
    void publicationFailureLeavesCommittedBookingRecoverable() {
        long show = shows.findByStartsAtAfterOrderByStartsAtAsc(LocalDateTime.now().plusDays(2)).getLast().getId();
        long owner = users.saveAndFlush(new AppUser("Offline", "offline@example.test", "fixture")).getId();
        doThrow(new RedisConnectionFailureException("Simulated outage")).when(redis)
                .convertAndSend(anyString(), contains("\"BOOKED\""));
        var hold = booking.createHold(show, owner, new BookingDtos.HoldRequest(List.of("B1")));
        var request = new BookingDtos.ConfirmRequest(hold.holdToken());
        var receipt = booking.confirmHold(owner, request);
        verify(redis, timeout(5000)).convertAndSend(anyString(), contains("\"BOOKED\""));
        assertEquals(receipt, booking.confirmHold(owner, request));
        assertEquals(List.of(receipt), booking.myBookings(owner));
    }

    @Test
    void twoIndependentServersDeliverOnlyCommittedChangesAndShareReceipts() throws Exception {
        long show = shows.findByStartsAtAfterOrderByStartsAtAsc(LocalDateTime.now().plusDays(2)).getLast().getId();
        long owner = users.saveAndFlush(new AppUser("Viewer", "live@example.test", "fixture")).getId();
        try (var peer = new SpringApplicationBuilder(MoviePortalApplication.class).run(
                "--server.port=0", "--app.demo-schedule.enabled=false",
                "--spring.datasource.url=" + POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + POSTGRES.getUsername(),
                "--spring.datasource.password=" + POSTGRES.getPassword(),
                "--spring.data.redis.host=" + REDIS.getHost(),
                "--spring.data.redis.port=" + REDIS.getMappedPort(6379));
             var client = HttpClient.newHttpClient();
             var first = new Viewer(client, env, show);
             var second = new Viewer(client, peer.getEnvironment(), show)) {
            first.awaitHeartbeat();
            second.awaitHeartbeat();
            transaction.executeWithoutResult(tx -> {
                booking.createHold(show, owner, new BookingDtos.HoldRequest(List.of("A2")));
                tx.setRollbackOnly();
            });
            var request = new BookingDtos.HoldRequest(List.of("A1"));
            var hold = booking.createHold(show, owner, request);
            expectBoth(first, second, show, "HELD");
            var other = peer.getBean(BookingService.class);
            other.releaseHold(owner, hold.holdToken());
            expectBoth(first, second, show, "RELEASED");
            var confirm = new BookingDtos.ConfirmRequest(other.createHold(show, owner, request).holdToken());
            expectBoth(first, second, show, "HELD");
            var receipt = booking.confirmHold(owner, confirm);
            expectBoth(first, second, show, "BOOKED");
            assertEquals(receipt, other.confirmHold(owner, confirm));
            assertEquals(List.of(receipt), other.myBookings(owner));
            // Race two independent transaction managers on the same PostgreSQL row.
            var start = new CountDownLatch(1);
            try (var pool = Executors.newFixedThreadPool(2)) {
                var rival = users.saveAndFlush(new AppUser("Rival", "rival@example.test", "fixture")).getId();
                var a = pool.submit(() -> compete(booking, owner, show, start));
                var b = pool.submit(() -> compete(other, rival, show, start));
                start.countDown();
                assertNotEquals(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS));
            }
            var winner = first.change();
            assertEquals(winner, second.change());
            assertEquals("A4", winner.get("seats").get(0).asString());
            // A subsequent committed change fences the publication queue for the retry.
            other.createHold(show, owner, new BookingDtos.HoldRequest(List.of("A3")));
            assertEquals("A3", first.change().get("seats").get(0).asString());
            assertEquals("A3", second.change().get("seats").get(0).asString());
        }
    }

    private boolean compete(BookingService service, long owner, long show, CountDownLatch start) throws Exception {
        start.await();
        try {
            service.createHold(show, owner, new BookingDtos.HoldRequest(List.of("A4")));
            return true;
        } catch (ApiException conflict) {
            assertEquals(409, conflict.getStatus().value());
            return false;
        }
    }

    private void expectBoth(Viewer first, Viewer second, long show, String type) throws Exception {
        JsonNode event = first.change();
        assertEquals(event, second.change());
        assertEquals(Set.of("showtimeId", "seats", "type", "revision"), Set.copyOf(event.propertyNames()));
        assertEquals(show, event.get("showtimeId").asLong());
        assertEquals(type, event.get("type").asString());
        assertEquals(json.valueToTree(List.of("A1")), event.get("seats"));
        assertDoesNotThrow(() -> java.util.UUID.fromString(event.get("revision").asString()));
    }

    private class Viewer implements WebSocket.Listener, AutoCloseable {
        final BlockingQueue<String> messages = new LinkedBlockingQueue<>();
        final StringBuilder frame = new StringBuilder();
        final WebSocket socket;

        Viewer(HttpClient client, Environment environment, long show) {
            var uri = URI.create("ws://localhost:" + environment.getRequiredProperty("local.server.port") + "/ws/shows/" + show);
            socket = client.newWebSocketBuilder().buildAsync(uri, this).orTimeout(15, TimeUnit.SECONDS).join();
        }

        @Override public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            frame.append(data);
            if (last) { messages.add(frame.toString()); frame.setLength(0); }
            ws.request(1);
            return null;
        }

        JsonNode next(boolean heartbeat) throws Exception {
            long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (System.nanoTime() < end) {
                var raw = messages.poll(end - System.nanoTime(), TimeUnit.NANOSECONDS);
                assertNotNull(raw, "Timed out waiting for WebSocket delivery");
                var message = json.readTree(raw);
                if (heartbeat ? message.get("type").asString().equals("HEARTBEAT") : message.has("revision")) return message;
            }
            throw new AssertionError("No matching message before deadline");
        }
        void awaitHeartbeat() throws Exception { next(true); }
        JsonNode change() throws Exception { return next(false); }
        @Override public void close() { socket.abort(); }
    }
}
