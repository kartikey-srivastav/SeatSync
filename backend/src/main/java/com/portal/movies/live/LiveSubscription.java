package com.portal.movies.live;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class LiveSubscription {
    private static final Logger log = LoggerFactory.getLogger(LiveSubscription.class);
    private final RedisMessageListenerContainer subscriber;
    private final StringRedisTemplate redis;
    private final LiveSockets sockets;

    LiveSubscription(@org.springframework.beans.factory.annotation.Qualifier("seatSubscriber") RedisMessageListenerContainer subscriber, StringRedisTemplate redis, LiveSockets sockets) {
        this.subscriber = subscriber;
        this.redis = redis;
        this.sockets = sockets;
    }

    @Scheduled(fixedDelay = 5000)
    public void checkSubscription() {
        if (!sockets.hasViewers()) return;
        try {
            if (!subscriber.isRunning()) subscriber.start();
            redis.convertAndSend(LiveConfig.CHANNEL, SeatNotifications.HEARTBEAT);
        } catch (RuntimeException offline) {
            log.debug("Availability subscription is offline", offline);
        }
    }
}
