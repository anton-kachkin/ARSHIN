package com.demo.arshin;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseBuilder;
import org.springframework.jdbc.datasource.embedded.EmbeddedDatabaseType;
import tools.jackson.databind.ObjectMapper;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class TypeLookupControllerTest {
    @Test
    void reusesCachedCardAndKeepsItAfterFailedUpdate() throws Exception {
        var calls = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var database = new EmbeddedDatabaseBuilder().setType(EmbeddedDatabaseType.H2)
                .generateUniqueName(true).addScript("schema.sql").build();
        try {
            server.createContext("/mit", exchange -> {
                int count = calls.incrementAndGet();
                String body = exchange.getRequestURI().getPath().equals("/mit")
                        ? """
                          {"result":{"count":1,"items":[{"number":"70204-18","mit_uuid":"abc"}]}}
                          """
                        : """
                          {"general":{"number":"70204-18","title":"Тип"},"meth":[{"title":"МП","doc_url":"https://example.org/mp"}],"mpi":[{"mpi":12}]}
                          """;
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().add("Content-Type", "application/json");
                exchange.sendResponseHeaders(count > 4 ? 503 : 200, bytes.length);
                exchange.getResponseBody().write(bytes);
                exchange.close();
            });
            server.start();
            String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
            var jdbc = JdbcClient.create(database);
            var controller = new TypeLookupController(url, 7, jdbc, new ObjectMapper());
            var first = controller.find("70204-18");
            assertEquals("МП", first.path("meth").path(0).path("title").asString());
            assertEquals(first, controller.find(" 70204-18 "));
            assertEquals(2, calls.get());
            controller.label(new TypeLookupController.MethodLabel("70204-18", "https://example.org/mp", "МП-01"));
            controller.refresh("70204-18");
            assertEquals("МП-01", controller.find("70204-18").path("meth").path(0).path("localLabel").asString());
            assertEquals(4, calls.get());
            jdbc.sql("UPDATE instrument_types SET checked_at=DATEADD('DAY', -8, CURRENT_TIMESTAMP)").update();
            assertTrue(controller.find("70204-18").path("stale").asBoolean());
            assertTrue(controller.find("70204-18").path("stale").asBoolean());
            assertEquals(5, calls.get());
            assertEquals(12, controller.list().get(0).path("mpi").path(0).path("mpi").asInt());
        } finally {
            server.stop(0);
            database.shutdown();
        }
    }
}
