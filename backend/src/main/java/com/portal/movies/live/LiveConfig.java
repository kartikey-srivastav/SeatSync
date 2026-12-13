package com.portal.movies.live;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.web.socket.config.annotation.*;

@Configuration
@EnableScheduling
@EnableWebSocket
public class LiveConfig implements WebSocketConfigurer {
    static final String CHANNEL = "seatsync.availability.v1";
    private final LiveSockets sockets;
    private final String[] origins;

    LiveConfig(LiveSockets sockets, @Value("${app.live.origins}") String[] origins) {
        this.sockets = sockets;
        this.origins = origins;
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        registry.addHandler(sockets, "/ws/shows/*").setAllowedOrigins(origins);
    }

    @Bean
    RedisMessageListenerContainer seatSubscriber(RedisConnectionFactory factory, SeatNotifications notifications) {
        var container = new RedisMessageListenerContainer() {
            @Override public boolean isAutoStartup() { return false; }
        };
        container.setConnectionFactory(factory);
        container.setRecoveryInterval(2000);
        container.addMessageListener(notifications, new ChannelTopic(CHANNEL));
        return container;
    }

    @Bean
    ThreadPoolTaskExecutor seatPublisherExecutor() {
        var executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(1);
        executor.setMaxPoolSize(1);
        executor.setQueueCapacity(256);
        executor.setThreadNamePrefix("seat-publish-");
        return executor;
    }
}
