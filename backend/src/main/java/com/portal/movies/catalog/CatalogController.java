package com.portal.movies.catalog;

import org.springframework.web.bind.annotation.*;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;

@RestController
@RequestMapping("/api")
public class CatalogController {
    private final CatalogService service;
    public CatalogController(CatalogService service){this.service=service;}
    @GetMapping("/movies") public List<CatalogDtos.MovieView> movies(){return service.movies();}
    @GetMapping("/shows") public List<CatalogDtos.ShowtimeView> shows(){return service.allUpcomingShows();}
    @GetMapping("/movies/{movieId}/shows") public List<CatalogDtos.ShowtimeView> showsForMovie(@PathVariable Long movieId){return service.showsForMovie(movieId);}
    @GetMapping("/shows/{showtimeId}/seats") public ResponseEntity<List<CatalogDtos.SeatView>> seats(@PathVariable Long showtimeId) {
        var snapshot = service.snapshot(showtimeId);
        var response = ResponseEntity.ok().cacheControl(CacheControl.noStore());
        if (snapshot.refreshAfterMs() != null) response.header("X-Seat-Refresh-After-Ms", snapshot.refreshAfterMs().toString());
        return response.body(snapshot.seats());
    }
}
