package com.portal.movies.booking;

import com.portal.movies.domain.*;
import com.portal.movies.repository.*;
import com.portal.movies.web.ApiException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.math.BigDecimal;
import com.portal.movies.config.CinemaTime;
import java.time.Clock;
import com.portal.movies.live.SeatChange;
import org.springframework.context.ApplicationEventPublisher;
import java.time.Instant;
import org.springframework.transaction.annotation.Isolation;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class BookingService {
    private static final int HOLD_DURATION_SECONDS = 300;
    private final ShowSeatRepository seats;
    private final MovieShowtimeRepository showtimes;
    private final AppUserRepository users;
    private final BookingRepository bookings;

    private final Clock clock;
    private final ApplicationEventPublisher events;

    public BookingService(ShowSeatRepository seats, MovieShowtimeRepository showtimes, AppUserRepository users, BookingRepository bookings, Clock clock, ApplicationEventPublisher events) {
        this.events = events;
        this.clock = clock;
        this.seats=seats; this.showtimes=showtimes; this.users=users; this.bookings=bookings;
    }

    /**
     * All requested seat rows are locked in id order inside one transaction. The lock is in PostgreSQL,
     * so it coordinates requests even when the API runs on multiple application instances.
     */
    @Transactional
    public BookingDtos.HoldResponse createHold(Long showtimeId, Long userId, BookingDtos.HoldRequest request) {
        if (!showtimes.existsById(showtimeId)) throw ApiException.notFound("Showtime not found.");
        users.findById(userId).orElseThrow(() -> ApiException.unauthorized("User account no longer exists."));

        List<String> labels = request.seats().stream().map(s -> s.trim().toUpperCase(Locale.ROOT)).distinct().sorted().toList();
        if (labels.size() != request.seats().size()) throw ApiException.badRequest("A seat can only be selected once.");
        seats.limitBookingLockWait();
        List<ShowSeat> lockedSeats = seats.lockSeats(showtimeId, labels);
        if (lockedSeats.size() != labels.size()) throw ApiException.badRequest("One or more seat labels are invalid for this show.");

        Instant now = clock.instant();
        requireOpen(lockedSeats.getFirst().getShowtime(), now);
        for (ShowSeat seat : lockedSeats) {
            boolean claimable = seat.getStatus() == SeatStatus.AVAILABLE || seat.holdHasExpired(now);
            if (!claimable) throw ApiException.conflict("Seat " + seat.getSeatLabel() + " is " + seat.getStatus().name().toLowerCase(Locale.ROOT) + ".");
        }

        String token = UUID.randomUUID().toString();
        Instant expiresAt = now.plusSeconds(HOLD_DURATION_SECONDS).truncatedTo(ChronoUnit.MICROS);
        lockedSeats.forEach(seat -> seat.hold(token, userId, expiresAt, labels.size()));
        seats.saveAll(lockedSeats);
        events.publishEvent(SeatChange.of(showtimeId, labels, SeatChange.Type.HELD));
        return new BookingDtos.HoldResponse(token, labels, expiresAt, HOLD_DURATION_SECONDS);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public BookingDtos.BookingView confirmHold(Long userId, BookingDtos.ConfirmRequest request) {
        UUID token = parseToken(request.holdToken());
        seats.limitBookingLockWait();
        List<ShowSeat> heldSeats = seats.lockSeatsByHold(token.toString(), userId);
        if (heldSeats.isEmpty()) {
            // A competing confirmation may have committed while SELECT FOR UPDATE was waiting.
            // READ COMMITTED gives this owner-scoped receipt lookup a fresh snapshot.
            return bookings.findByConfirmationTokenAndUser_Id(token, userId).map(this::view)
                    .orElseThrow(() -> ApiException.conflict("No confirmable hold for this token."));
        }
        Instant now = clock.instant();
        if (!completeLiveGroup(heldSeats, now)) throw ApiException.conflict("Hold is expired or incomplete.");
        MovieShowtime showtime = heldSeats.getFirst().getShowtime();
        requireOpen(showtime, now);
        AppUser user = users.findById(userId).orElseThrow(() -> ApiException.unauthorized("User account no longer exists."));
        BigDecimal total = BigDecimal.ZERO;
        for (ShowSeat seat : heldSeats) {
            total = total.add(seat.getPriceAmount());
        }
        String code = "MT-" + UUID.randomUUID().toString().replace("-", "").substring(0, 12).toUpperCase(Locale.ROOT);
        Booking booking = bookings.saveAndFlush(new Booking(code, user, showtime, total, token));
        for (ShowSeat seat : heldSeats) {
            booking.addSeat(new BookingSeat(seat.getSeatLabel(), seat.getPriceAmount()));
            seat.book(booking);
        }
        bookings.save(booking);
        seats.saveAll(heldSeats);
        notifyChange(heldSeats, SeatChange.Type.BOOKED);
        return view(booking);
    }

    @Transactional
    public void releaseHold(Long userId, String holdToken) {
        String token = parseToken(holdToken).toString();
        seats.limitBookingLockWait();
        List<ShowSeat> heldSeats = seats.lockSeatsByHold(token, userId);
        if (heldSeats.isEmpty()) return; // Safe to retry a release.
        for (ShowSeat seat : heldSeats) {
            seat.release();
        }
        seats.saveAll(heldSeats);
        notifyChange(heldSeats, SeatChange.Type.RELEASED);
    }

    @Transactional(readOnly = true)
    public List<BookingDtos.ActiveHold> activeHolds(Long userId) {
        Instant now = clock.instant();
        Map<String, List<ShowSeat>> groups = new LinkedHashMap<>();
        for (ShowSeat seat : seats.activeForOwner(userId, now)) {
            groups.computeIfAbsent(seat.getHoldToken(), ignored -> new ArrayList<>()).add(seat);
        }
        List<BookingDtos.ActiveHold> result = new ArrayList<>();
        for (var group : groups.values()) {
            ShowSeat first = group.getFirst();
            if (completeLiveGroup(group, now) && now.isBefore(cutoff(first.getShowtime()))) {
                result.add(new BookingDtos.ActiveHold(first.getShowtime().getId(), first.getHoldToken(),
                        group.stream().map(ShowSeat::getSeatLabel).toList(), first.getHoldExpiresAt()));
            }
        }
        return result;
    }

    private static boolean completeLiveGroup(List<ShowSeat> group, Instant now) {
        ShowSeat first = group.getFirst();
        return group.stream().allMatch(s -> s.getStatus() == SeatStatus.HELD && s.getHoldSize() == group.size()
                && s.getShowtime().getId().equals(first.getShowtime().getId())
                && s.getHoldExpiresAt().equals(first.getHoldExpiresAt()) && now.isBefore(s.getHoldExpiresAt()));
    }

    private void notifyChange(List<ShowSeat> rows, SeatChange.Type type) {
        events.publishEvent(SeatChange.of(rows.getFirst().getShowtime().getId(),
                rows.stream().map(ShowSeat::getSeatLabel).toList(), type));
    }

    private static Instant cutoff(MovieShowtime showtime) {
        return showtime.getStartsAt().atZone(CinemaTime.ZONE).toInstant();
    }

    private static void requireOpen(MovieShowtime showtime, Instant now) {
        if (!now.isBefore(cutoff(showtime))) throw ApiException.conflict("Booking closed at show start.");
    }

    private static UUID parseToken(String value) {
        String text = value.trim();
        try {
            UUID token = UUID.fromString(text);
            if (token.toString().equalsIgnoreCase(text)) return token;
        } catch (IllegalArgumentException ignored) {
            // Use the same validation response for every malformed token.
        }
        throw ApiException.badRequest("Hold token must be a UUID.");
    }

    @Transactional(readOnly = true)
    public List<BookingDtos.BookingView> myBookings(Long userId) {
        return bookings.findByUser_IdOrderByBookedAtDesc(userId).stream().map(this::view).toList();
    }

    private BookingDtos.BookingView view(Booking b) {
        List<String> labels = new ArrayList<>();
        for (BookingSeat seat : b.getSeats()) {
            labels.add(seat.getSeatLabel());
        }
        Collections.sort(labels);
        return new BookingDtos.BookingView(b.getId(), b.getBookingCode(), b.getShowtime().getMovie().getTitle(),
                b.getShowtime().getStartsAt(), b.getShowtime().getVenue(), b.getShowtime().getScreenName(), labels,
                b.getTotalAmount(), b.getBookedAt());
    }
}
