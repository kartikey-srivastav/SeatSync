package com.portal.movies.live;

import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.io.IOException;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class LiveSockets extends TextWebSocketHandler {
    private record Viewer(long show, WebSocketSession socket) {}
    private final ConcurrentHashMap<String, Viewer> viewers = new ConcurrentHashMap<>();

    public LiveSockets(io.micrometer.core.instrument.MeterRegistry metrics) {
        metrics.gauge("seatsync.websocket.connections", viewers, java.util.Map::size);
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession socket) throws IOException {
        var path = socket.getUri().getPath();
        try {
            long show = Long.parseLong(path.substring(path.lastIndexOf('/') + 1));
            if (show <= 0) throw new NumberFormatException();
            socket.setTextMessageSizeLimit(256);
            var viewer = new Viewer(show, new ConcurrentWebSocketSessionDecorator(socket, 2000, 8192));
            viewers.put(socket.getId(), viewer);
            send(viewer, new TextMessage("{\"type\":\"READY\"}"));
        } catch (NumberFormatException invalid) {
            socket.close(CloseStatus.BAD_DATA);
        }
    }

    @Override
    protected void handleTextMessage(WebSocketSession socket, TextMessage message) throws IOException {
        socket.close(CloseStatus.POLICY_VIOLATION);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession socket, CloseStatus status) {
        viewers.remove(socket.getId());
    }

    boolean hasViewers() { return !viewers.isEmpty(); }

    void broadcast(long show, String json) {
        var message = new TextMessage(json);
        viewers.forEach((id, viewer) -> {
            if (show == 0 || viewer.show == show) send(viewer, message);
        });
    }

    private void send(Viewer viewer, TextMessage message) {
        try {
            viewer.socket.sendMessage(message);
        } catch (IOException | RuntimeException disconnected) {
            viewers.remove(viewer.socket.getId());
            try { viewer.socket.close(); } catch (IOException ignored) { }
        }
    }
}
