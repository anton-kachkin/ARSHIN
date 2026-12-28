package com.demo.arshin;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.MediaType;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "spring.datasource.url=jdbc:h2:mem:journal")
class ArshinApplicationTests {

    @LocalServerPort
    int port;

    private final ObjectMapper mapper = new ObjectMapper();

    private RestClient client() {
        return RestClient.create("http://127.0.0.1:" + port + "/api/verifications");
    }

    private ObjectNode example() {
        ObjectNode entry = (ObjectNode) mapper.readTree("""
                {
                  "revision":0, "typeNumber":"70204-18", "title":"Газоанализатор",
                  "numberKind":"factory", "number":"000123", "modification":"ИГМ-11",
                  "owner":"", "metrologist":"Тестов", "signCipher":"ТСТ",
                  "verifiedOn":"2026-12-24", "kind":2, "document":"МП", "calibration":false,
                  "suitable":true, "signPass":false, "signMi":false, "primaryOnly":false,
                  "months":12, "validUntil":"2027-12-20", "samples":[],
                  "instruments":[{"typeNumber":"123","numberKind":"inventory","number":"И-01"}],
                  "temperature":"22 °C", "pressure":"758 мм рт. ст.", "humidity":"36%"
                }
                """);
        return entry.put("id", UUID.randomUUID().toString());
    }

    private int save(ObjectNode entry) {
        return client().post().contentType(MediaType.APPLICATION_JSON)
                .body(entry).retrieve().body(Integer.class);
    }

    @Test
    void preservesManualDateAndGuardsAgainstDuplicatesAndStaleEdits() {
        var entry = example();
        assertEquals(1, save(entry));
        assertEquals(1, save(entry));
        var page = client().get().uri("?search=000123&suitable=true&kind=2&date=2026-12-24")
                .retrieve().body(ObjectNode.class);
        assertEquals(1, page.get("total").asInt());
        var stored = (ObjectNode) page.get("entries").get(0);
        assertEquals("2027-12-20", stored.get("validUntil").asString());
        assertEquals(2, save(stored.put("notes", "Правка")));
        assertThrows(HttpClientErrorException.Conflict.class, () -> save(stored.put("notes", "Другая правка")));
    }

    @Test
    void negativeResultRequiresReasonAndExcludesPositiveFields() {
        var entry = example().put("suitable", false).put("number", "002");
        assertThrows(HttpClientErrorException.BadRequest.class, () -> save(entry));
        entry.remove(java.util.List.of("signPass", "signMi", "months", "validUntil"));
        assertThrows(HttpClientErrorException.BadRequest.class, () -> save(entry));
        entry.put("reasons", "Превышена погрешность");
        assertEquals(1, save(entry));
        assertThrows(HttpClientErrorException.BadRequest.class, () -> save(entry.put("signPass", false)));
    }

}
