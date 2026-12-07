package com.cobalt.freight;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import jakarta.servlet.ServletContextEvent;
import jakarta.servlet.ServletContextListener;

public class OracleListener implements ServletContextListener {
    private HttpServer server;

    @Override
    public void contextInitialized(ServletContextEvent event) {
        try {
            server = HttpServer.create(new InetSocketAddress("0.0.0.0", 9090), 0);
            server.createContext("/oracle", this::handle);
            server.start();
        } catch (IOException e) {
            throw new IllegalStateException("Unable to start oracle listener", e);
        }
    }

    private void handle(HttpExchange exchange) throws IOException {
        if (!exchange.getRequestURI().getPath().equals("/oracle")) {
            exchange.sendResponseHeaders(404, -1);
            exchange.close();
            return;
        }
        if (!"GET".equals(exchange.getRequestMethod())) {
            exchange.sendResponseHeaders(405, -1);
            exchange.close();
            return;
        }
        byte[] body = ("{\"solved\":" + OracleState.isSolved() + "}").getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(200, body.length);
        try (OutputStream output = exchange.getResponseBody()) {
            output.write(body);
        }
    }

    @Override
    public void contextDestroyed(ServletContextEvent event) {
        if (server != null) {
            server.stop(0);
        }
    }
}
