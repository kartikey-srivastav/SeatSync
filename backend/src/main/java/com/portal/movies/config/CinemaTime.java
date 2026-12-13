package com.portal.movies.config;

import java.time.Clock;
import java.time.ZoneId;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class CinemaTime {
    public static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");

    @Bean
    Clock bookingClock() {
        return Clock.systemUTC();
    }
}
