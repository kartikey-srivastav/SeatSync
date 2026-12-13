package com.portal.movies.live;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.TaskExecutor;
import org.springframework.data.redis.connection.Message;
import org.springframework.data.redis.connection.MessageListener;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import tools.jackson.databind.ObjectMapper;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.RejectedExecutionException;

@Component
public class SeatNotifications implements MessageListener {
    static final String HEARTBEAT = "heartbeat";
    private static final Logger log = LoggerFactory.getLogger(SeatNotifications.class);
    private final StringRedisTemplate redis;
    private final LiveSockets sockets;
    private final ObjectMapper json;
    private final TaskExecutor executor;

    SeatNotifications(StringRedisTemplate redis, LiveSockets sockets, ObjectMapper json,
                      @Qualifier("seatPublisherExecutor") TaskExecutor executor) {
        this.redis = redis;
        this.sockets = sockets;
        this.json = json;
        this.executor = executor;
    }

    @TransactionalEventListener
    public void afterCommit(SeatChange change) {
        try {
            executor.execute(() -> {
                try { redis.convertAndSend(LiveConfig.CHANNEL, json.writeValueAsString(change)); }
                catch (RuntimeException offline) { log.warn("Availability notification could not be published", offline); }
            });
        } catch (RejectedExecutionException busy) {
            log.warn("Availability queue full or stopping; clients will reconcile");
        }
    }

    @Override
    public void onMessage(Message message, byte[] pattern) {
        if (message.getBody().length > 2048) return;
        String body = new String(message.getBody(), StandardCharsets.UTF_8);
        if (HEARTBEAT.equals(body)) {
            sockets.broadcast(0, "{\"type\":\"HEARTBEAT\"}");
            return;
        }
        try {
            SeatChange change = json.readValue(body, SeatChange.class);
            sockets.broadcast(change.showtimeId(), json.writeValueAsString(change));
        } catch (RuntimeException malformed) {
            log.warn("Discarded malformed availability notification");
        }
    }
}
