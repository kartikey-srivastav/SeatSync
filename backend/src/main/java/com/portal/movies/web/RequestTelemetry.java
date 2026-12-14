package com.portal.movies.web;

import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

import java.io.IOException;
import java.util.UUID;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestTelemetry extends OncePerRequestFilter {
    private static final Logger log = LoggerFactory.getLogger(RequestTelemetry.class);
    private final MeterRegistry metrics;

    public RequestTelemetry(MeterRegistry metrics) {
        this.metrics = metrics;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String id = UUID.randomUUID().toString();
        response.setHeader("X-Request-ID", id);
        try (var ignored = MDC.putCloseable("requestId", id)) {
            chain.doFilter(request, response);
            String route = String.valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
            String operation = switch (route) {
                case "/api/shows/{showtimeId}/holds" -> "hold";
                case "/api/holds/{holdToken}" -> "release";
                case "/api/holds/confirm" -> "confirm";
                default -> null;
            };
            if (operation != null) {
                int status = response.getStatus();
                metrics.counter("seatsync.booking.requests", "operation", operation,
                        "status", Integer.toString(status)).increment();
                if (status >= 500) log.warn("Booking request finished operation={} status={}", operation, status);
            }
        }
    }
}
