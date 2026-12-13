package com.portal.movies.booking;

import jakarta.validation.Valid;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@RequestMapping("/api")
public class BookingController {
    private final BookingService service;
    public BookingController(BookingService service){this.service=service;}

    @Operation(summary = "Hold one to eight available seats for five minutes before show start")
    @PostMapping("/shows/{showtimeId}/holds") @ResponseStatus(HttpStatus.CREATED) @SecurityRequirement(name = "bearerAuth")
    public BookingDtos.HoldResponse hold(@PathVariable Long showtimeId, @AuthenticationPrincipal Long userId,
                                         @Valid @RequestBody BookingDtos.HoldRequest request) {
        return service.createHold(showtimeId, userId, request);
    }
    @Operation(summary = "Release an owned hold; repeated release succeeds")
    @DeleteMapping("/holds/{holdToken}") @ResponseStatus(HttpStatus.NO_CONTENT) @SecurityRequirement(name = "bearerAuth")
    public void release(@PathVariable String holdToken, @AuthenticationPrincipal Long userId) {
        service.releaseHold(userId, holdToken);
    }

    @GetMapping("/holds/me") @SecurityRequirement(name = "bearerAuth")
    @Operation(summary = "Recover complete, unexpired holds for the authenticated account before show start")
    public List<BookingDtos.ActiveHold> activeHolds(@AuthenticationPrincipal Long userId) {
        return service.activeHolds(userId);
    }

    @Operation(summary = "Confirm a live hold or recover its original receipt",
            description = "Owner retries return the same booking, including after expiry or show start.")
    @ApiResponse(responseCode = "201", description = "Confirmed receipt, including an owner replay", useReturnTypeSchema = true)
    @ApiResponse(responseCode = "400", description = "Invalid hold token format")
    @ApiResponse(responseCode = "401", description = "Authentication required")
    @ApiResponse(responseCode = "409", description = "No confirmable hold or booking has closed")
    @ApiResponse(responseCode = "503", description = "Temporary database contention; retry the same token")
    @PostMapping("/holds/confirm") @ResponseStatus(HttpStatus.CREATED) @SecurityRequirement(name = "bearerAuth")
    public BookingDtos.BookingView confirm(@AuthenticationPrincipal Long userId, @Valid @RequestBody BookingDtos.ConfirmRequest request) {
        return service.confirmHold(userId, request);
    }
    @GetMapping("/bookings/me") @SecurityRequirement(name = "bearerAuth") public List<BookingDtos.BookingView> myBookings(@AuthenticationPrincipal Long userId) {
        return service.myBookings(userId);
    }
}
