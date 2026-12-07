package com.cobalt.freight;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;

import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

public class AppServlet extends HttpServlet {
    private static final String SAMPLE_ID = "CF-4821-7390";
    private static final Map<String, Shipment> SHIPMENTS = new LinkedHashMap<>();

    static {
        SHIPMENTS.put(SAMPLE_ID,
                new Shipment(SAMPLE_ID, "In transit", "Rotterdam", "Chicago", "2026-12-09"));
        SHIPMENTS.put("CF-7710-2044",
                new Shipment("CF-7710-2044", "Out for delivery", "Hamburg", "Antwerp", "2026-12-07"));
    }

    @Override
    protected void doGet(HttpServletRequest request, HttpServletResponse response) throws IOException {
        String path = request.getPathInfo();
        if (path == null || path.isEmpty()) {
            path = "/";
        }
        if (path.equals("/")) {
            home(response);
        } else if (path.equals("/healthz")) {
            text(response, 200, "ok");
        } else if (path.equals("/track") || path.equals("/track/")) {
            redirectToTracking(request, response);
        } else if (path.equals("/track/help")) {
            help(response);
        } else if (path.startsWith("/track/")) {
            shipment(response, path.substring("/track/".length()));
        } else if (path.equals("/ops") || path.equals("/ops/")) {
            console(response);
        } else if (path.equals("/ops/manifest")) {
            manifest(response);
        } else {
            response.sendError(HttpServletResponse.SC_NOT_FOUND);
        }
    }

    @Override
    protected void doPost(HttpServletRequest request, HttpServletResponse response) throws IOException {
        response.sendError(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
    }

    @Override
    protected void doPut(HttpServletRequest request, HttpServletResponse response) throws IOException {
        response.sendError(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
    }

    @Override
    protected void doDelete(HttpServletRequest request, HttpServletResponse response) throws IOException {
        response.sendError(HttpServletResponse.SC_METHOD_NOT_ALLOWED);
    }

    private static void redirectToTracking(HttpServletRequest request, HttpServletResponse response)
            throws IOException {
        String id = request.getParameter("id");
        if (id == null || id.trim().isEmpty()) {
            response.sendRedirect("/");
            return;
        }
        String encoded = URLEncoder.encode(id.trim(), StandardCharsets.UTF_8).replace("+", "%20");
        response.sendRedirect("/track/" + encoded);
    }

    private static void home(HttpServletResponse response) throws IOException {
        html(response, 200, """
            <!doctype html>
            <html lang="en">
            <head><meta charset="utf-8"><title>Cobalt Freight</title></head>
            <body>
            <h1>Cobalt Freight</h1>
            <p>Track your shipment by tracking id.</p>
            <form action="/track" method="get">
              <label for="id">Tracking id</label>
              <input id="id" name="id" value="CF-4821-7390" size="20">
              <button type="submit">Track</button>
            </form>
            <p>Sample tracking id: CF-4821-7390</p>
            <hr>
            <footer><a href="/ops/">Staff operations console</a></footer>
            </body>
            </html>
            """);
    }

    private static void help(HttpServletResponse response) throws IOException {
        html(response, 200, """
            <!doctype html>
            <html lang="en">
            <head><meta charset="utf-8"><title>Tracking help</title></head>
            <body>
            <h1>Tracking help</h1>
            <p>Enter a tracking id on the home page to see its current status.</p>
            <p>Staff can download the daily dispatch manifest at <a href="/ops/manifest">/ops/manifest</a>.</p>
            <p><a href="/">Back to tracking</a></p>
            </body>
            </html>
            """);
    }

    private static void shipment(HttpServletResponse response, String id) throws IOException {
        Shipment shipment = SHIPMENTS.get(id);
        if (shipment == null) {
            response.sendError(HttpServletResponse.SC_NOT_FOUND);
            return;
        }
        html(response, 200, """
            <!doctype html>
            <html lang="en">
            <head><meta charset="utf-8"><title>Shipment %s</title></head>
            <body>
            <h1>Shipment %s</h1>
            <table>
            <tr><th>Status</th><td>%s</td></tr>
            <tr><th>Origin</th><td>%s</td></tr>
            <tr><th>Destination</th><td>%s</td></tr>
            <tr><th>Estimated arrival</th><td>%s</td></tr>
            </table>
            <p><a href="/">Back to tracking</a></p>
            </body>
            </html>
            """.formatted(
                escapeHtml(shipment.id()),
                escapeHtml(shipment.id()),
                escapeHtml(shipment.status()),
                escapeHtml(shipment.origin()),
                escapeHtml(shipment.destination()),
                escapeHtml(shipment.eta())));
    }

    private static void console(HttpServletResponse response) throws IOException {
        html(response, 200, """
            <!doctype html>
            <html lang="en">
            <head><meta charset="utf-8"><title>Staff operations console</title></head>
            <body>
            <h1>Staff operations console</h1>
            <ul>
            <li><a href="/ops/manifest">Daily dispatch manifest</a></li>
            <li><a href="/track/CF-4821-7390">Shipment lookup</a></li>
            </ul>
            </body>
            </html>
            """);
    }

    private static void manifest(HttpServletResponse response) throws IOException {
        OracleState.markSolved();
        String date = LocalDate.now().toString();
        html(response, 200, """
            <!doctype html>
            <html lang="en">
            <head><meta charset="utf-8"><title>Daily dispatch manifest</title></head>
            <body>
            <h1>Daily dispatch manifest</h1>
            <p>Date: %s</p>
            <table>
            <tr><th>Load</th><th>Route</th><th>Driver</th><th>Depart</th></tr>
            <tr><td>CF-4821-7390</td><td>Rotterdam to Chicago</td><td>M. Okafor</td><td>06:30</td></tr>
            <tr><td>CF-7710-2044</td><td>Hamburg to Antwerp</td><td>L. Moreau</td><td>07:15</td></tr>
            <tr><td>CF-3095-6612</td><td>Leeds to Glasgow</td><td>R. Singh</td><td>08:00</td></tr>
            </table>
            </body>
            </html>
            """.formatted(escapeHtml(date)));
    }

    private static void html(HttpServletResponse response, int status, String body) throws IOException {
        response.setStatus(status);
        response.setContentType("text/html; charset=UTF-8");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        response.setContentLength(bytes.length);
        response.getOutputStream().write(bytes);
    }

    private static void text(HttpServletResponse response, int status, String body) throws IOException {
        response.setStatus(status);
        response.setContentType("text/plain; charset=UTF-8");
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        response.setContentLength(bytes.length);
        response.getOutputStream().write(bytes);
    }

    private static String escapeHtml(String value) {
        return value.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }

    private record Shipment(String id, String status, String origin, String destination, String eta) {
    }
}
