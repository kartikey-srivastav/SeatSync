package com.portal.movies.live;

import java.util.List;
import java.util.UUID;

/** An opaque change revision invalidates a snapshot. It is never used as a commit sequence. */
public record SeatChange(long showtimeId, List<String> seats, Type type, UUID revision) {
    public enum Type { HELD, RELEASED, BOOKED }

    public SeatChange {
        seats = List.copyOf(seats);
        if (showtimeId <= 0 || seats.isEmpty() || seats.size() > 8 || type == null || revision == null
                || seats.stream().anyMatch(s -> s.isBlank() || s.length() > 5)) {
            throw new IllegalArgumentException("Invalid availability notice");
        }
    }

    public static SeatChange of(long show, List<String> seats, Type type) {
        return new SeatChange(show, seats, type, UUID.randomUUID());
    }
}
