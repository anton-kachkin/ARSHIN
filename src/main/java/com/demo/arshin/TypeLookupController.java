package com.demo.arshin;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

@RestController
public class TypeLookupController {
    private static final Logger log = LoggerFactory.getLogger(TypeLookupController.class);
    private final RestClient registry;
    private final JdbcClient jdbc;
    private final ObjectMapper mapper;
    private final String source;
    private final int cacheDays;
    private long lastResponse;

    public TypeLookupController(@Value("${arshin.api-url}") String url,
                                @Value("${arshin.cache-days}") int cacheDays,
                                JdbcClient jdbc, ObjectMapper mapper) {
        this.source = url;
        this.cacheDays = cacheDays;
        this.jdbc = jdbc;
        this.mapper = mapper;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(3500);
        factory.setReadTimeout(5000);
        registry = RestClient.builder().baseUrl(url).requestFactory(factory).build();
    }

    private ObjectNode readCard(ResultSet row, int index) throws SQLException {
        Instant checked = row.getTimestamp("checked_at").toInstant();
        ObjectNode card = (ObjectNode) mapper.readTree(row.getString("payload"));
        return card.put("checkedAt", checked.toString())
                .put("stale", !checked.plus(cacheDays, ChronoUnit.DAYS).isAfter(Instant.now()));
    }

    @GetMapping("/api/types")
    List<ObjectNode> list() {
        return jdbc.sql("SELECT checked_at, payload FROM instrument_types WHERE source=? ORDER BY registry_number")
                .param(source).query(this::readCard).list();
    }

    @GetMapping("/api/type")
    JsonNode find(@RequestParam @NotBlank @Size(max = 32) String number) {
        return resolve(number, false);
    }

    @PostMapping("/api/type/refresh")
    JsonNode refresh(@RequestParam @NotBlank @Size(max = 32) String number) {
        return resolve(number, true);
    }

    private ObjectNode cached(String key) {
        return jdbc.sql("SELECT checked_at, payload FROM instrument_types WHERE source=? AND registry_number=?")
                .params(source, key).query(this::readCard).optional().orElse(null);
    }

    record MethodLabel(@NotBlank @Size(max = 32) String number,
                       @NotBlank String url, @Size(max = 128) @NotNull String label) {}

    @PostMapping("/api/type/method")
    synchronized void label(@RequestBody @Valid MethodLabel request) {
        String key = request.number().strip().toUpperCase(Locale.ROOT);
        ObjectNode card = cached(key);
        if (card == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        boolean found = false;
        for (JsonNode method : card.path("meth")) {
            if (request.url().equals(method.path("doc_url").asString(""))) {
                ((ObjectNode) method).put("localLabel", request.label().strip());
                found = true;
            }
        }
        if (!found) throw new ResponseStatusException(HttpStatus.CONFLICT);
        card.remove(List.of("checkedAt", "stale"));
        jdbc.sql("UPDATE instrument_types SET payload=? WHERE source=? AND registry_number=?")
                .params(mapper.writeValueAsString(card), source, key).update();
    }

    private void keepLabels(ObjectNode previous, JsonNode updated) {
        if (previous == null) return;
        for (JsonNode old : previous.path("meth")) {
            if (!old.has("localLabel") || !old.hasNonNull("doc_url")) continue;
            for (JsonNode method : updated.path("meth")) {
                if (method.isObject() && old.get("doc_url").equals(method.get("doc_url"))) {
                    ((ObjectNode) method).put("localLabel", old.get("localLabel").asString());
                }
            }
        }
    }

    // После ожидания параллельного запроса повторно проверяем локальную карточку.
    private JsonNode resolve(String number, boolean force) {
        String key = number.strip().toUpperCase(Locale.ROOT);
        ObjectNode previous = cached(key);
        if (!force && previous != null && !previous.path("stale").asBoolean()) {
            return previous;
        }
        synchronized (this) {
            ObjectNode current = cached(key);
            if (current != null && !current.equals(previous)) {
                return current;
            }
            if (current != null && !force && jdbc.sql("""
                    SELECT COUNT(*) FROM instrument_types
                    WHERE source=? AND registry_number=? AND retry_after > CURRENT_TIMESTAMP
                    """).params(source, key).query(Integer.class).single() > 0) {
                return current;
            }
            try {
                JsonNode card = download(key);
                if (!card.path("general").path("number").asString("").equalsIgnoreCase(key)
                        || card.path("general").path("title").asString("").isBlank()) {
                    throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
                }
                keepLabels(current, card);
                jdbc.sql("""
                        MERGE INTO instrument_types (source, registry_number, checked_at, payload, retry_after)
                        KEY (source, registry_number) VALUES (?, ?, CURRENT_TIMESTAMP, ?, NULL)
                        """).params(source, key, mapper.writeValueAsString(card)).update();
                return cached(key);
            } catch (ResponseStatusException ex) {
                if (current == null || force) throw ex;
                jdbc.sql("""
                        UPDATE instrument_types SET retry_after=DATEADD('MINUTE', 15, CURRENT_TIMESTAMP)
                        WHERE source=? AND registry_number=?
                        """).params(source, key).update();
                return current.put("stale", true);
            }
        }
    }

    private JsonNode download(String number) {
        try {
            var result = request("/mit?number={number}", number.strip()).path("result");
            var item = result.path("items").path(0);
            if (result.path("count").asInt() != 1
                    || !number.strip().equalsIgnoreCase(item.path("number").asString(""))) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND);
            }
            return request("/mit/{uuid}", item.path("mit_uuid").asString());
        } catch (RestClientException ex) {
            log.warn("Ошибка при запросе типа СИ в Аршине: {}", ex.getMessage());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
    }

    // «АРШИН» допускает не более двух запросов в секунду с одного IP.
    private JsonNode request(String path, String value) {
        try {
            if (lastResponse != 0) {
                TimeUnit.NANOSECONDS.sleep(TimeUnit.MILLISECONDS.toNanos(1100) - (System.nanoTime() - lastResponse));
            }
            try {
                return fetch(path, value);
            } catch (HttpClientErrorException.TooManyRequests ex) {
                TimeUnit.SECONDS.sleep(2);
                return fetch(path, value);
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        } finally {
            lastResponse = System.nanoTime();
        }
    }

    private JsonNode fetch(String path, String value) {
        JsonNode body = registry.get().uri(path, value).retrieve().body(JsonNode.class);
        if (body == null) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        }
        return body;
    }
}
