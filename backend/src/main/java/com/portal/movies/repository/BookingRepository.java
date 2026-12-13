package com.portal.movies.repository;

import com.portal.movies.domain.Booking;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface BookingRepository extends JpaRepository<Booking, Long> {
    @EntityGraph(attributePaths = {"showtime", "showtime.movie", "seats"})
    Optional<Booking> findByConfirmationTokenAndUser_Id(UUID token, Long userId);

    @EntityGraph(attributePaths = {"showtime", "showtime.movie", "seats"})
    List<Booking> findByUser_IdOrderByBookedAtDesc(Long userId);
}
