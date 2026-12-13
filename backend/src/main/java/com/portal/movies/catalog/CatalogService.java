package com.portal.movies.catalog;

import com.portal.movies.domain.Movie;
import com.portal.movies.domain.MovieShowtime;
import com.portal.movies.domain.SeatStatus;
import com.portal.movies.repository.MovieRepository;
import com.portal.movies.repository.MovieShowtimeRepository;
import com.portal.movies.repository.ShowSeatRepository;
import com.portal.movies.web.ApiException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import com.portal.movies.config.CinemaTime;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;

@Service
public class CatalogService {
    private final MovieRepository movies; private final MovieShowtimeRepository showtimes; private final ShowSeatRepository seats;
    private final Clock clock;
    public CatalogService(MovieRepository movies, MovieShowtimeRepository showtimes, ShowSeatRepository seats, Clock clock) {
        this.clock = clock;
        this.movies=movies; this.showtimes=showtimes; this.seats=seats;
    }
    @Transactional(readOnly = true)
    public List<CatalogDtos.MovieView> movies() {
        return movies.findAllByOrderByTitleAsc().stream().map(this::movieView).toList();
    }
    @Transactional(readOnly = true)
    public List<CatalogDtos.ShowtimeView> allUpcomingShows() {
        return showtimes.findByStartsAtAfterOrderByStartsAtAsc(LocalDateTime.ofInstant(clock.instant(), CinemaTime.ZONE)).stream().map(this::showView).toList();
    }
    @Transactional(readOnly = true)
    public List<CatalogDtos.ShowtimeView> showsForMovie(Long movieId) {
        if (!movies.existsById(movieId)) throw ApiException.notFound("Movie not found.");
        return showtimes.findByMovie_IdAndStartsAtAfterOrderByStartsAtAsc(movieId, LocalDateTime.ofInstant(clock.instant(), CinemaTime.ZONE)).stream().map(this::showView).toList();
    }
    @Transactional(readOnly = true)
    public List<CatalogDtos.SeatView> seatsForShow(Long showtimeId) {
        return snapshot(showtimeId).seats();
    }

    public record Snapshot(List<CatalogDtos.SeatView> seats, Long refreshAfterMs) {}

    @Transactional(readOnly = true)
    public Snapshot snapshot(Long showtimeId) {
        if (!showtimes.existsById(showtimeId)) throw ApiException.notFound("Showtime not found.");
        var rows = seats.findByShowtime_IdOrderByRowLabelAscSeatNumberAsc(showtimeId);
        Instant now = clock.instant();
        Long next = rows.stream().filter(s -> s.getStatus() == SeatStatus.HELD)
                .map(s -> s.getHoldExpiresAt()).filter(expiry -> expiry.isAfter(now))
                .min(Instant::compareTo).map(expiry -> java.time.Duration.between(now, expiry).toMillis() + 1).orElse(null);
        var views = rows.stream().map(seat -> {
            String status = seat.getStatus()==SeatStatus.HELD && seat.holdHasExpired(now) ? "AVAILABLE" : seat.getStatus().name();
            return new CatalogDtos.SeatView(seat.getId(), seat.getSeatLabel(), seat.getRowLabel(), seat.getSeatNumber(), status, seat.getPriceAmount());
        }).toList();
        return new Snapshot(views, next);
    }
    private CatalogDtos.MovieView movieView(Movie m){return new CatalogDtos.MovieView(m.getId(),m.getTitle(),m.getGenre(),m.getRuntimeMinutes(),m.getRating(),m.getLanguage(),m.getSynopsis(),m.getPosterTheme());}
    private CatalogDtos.ShowtimeView showView(MovieShowtime s){return new CatalogDtos.ShowtimeView(s.getId(),s.getMovie().getId(),s.getMovie().getTitle(),s.getStartsAt(),s.getVenue(),s.getScreenName());}
}
