package com.demo.arshin;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/verifications")
public class JournalController {
    private static final int PAGE_SIZE = 25;
    private final JdbcClient jdbc;
    private final ObjectMapper mapper;

    public JournalController(JdbcClient jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    record Page(List<Verification> entries, long total, int pageSize) {}

    @GetMapping
    Page list(@RequestParam(defaultValue = "") @Size(max = 512) String search,
              @RequestParam(required = false) Boolean suitable,
              @RequestParam(required = false) Integer kind,
              @RequestParam(required = false) LocalDate date,
              @RequestParam(defaultValue = "0") @Min(0) int page) {
        String filter = """
                 FROM verifications
                 WHERE LOCATE(LOWER(?), LOWER(search_text)) > 0
                   AND (? IS NULL OR suitable = ?)
                   AND (? IS NULL OR kind = ?)
                   AND (? IS NULL OR verified_on = ?)
                """;
        Object[] args = {search.strip(), suitable, suitable, kind, kind, date, date};
        long count = jdbc.sql("SELECT COUNT(*)" + filter).params(args).query(Long.class).single();
        List<Verification> rows = jdbc.sql("SELECT payload" + filter
                        + " ORDER BY verified_on DESC, created_at DESC, id LIMIT ? OFFSET ?")
                .params(args).param(PAGE_SIZE).param((long) page * PAGE_SIZE)
                .query((rs, i) -> mapper.readValue(rs.getString(1), Verification.class)).list();
        return new Page(rows, count, PAGE_SIZE);
    }

    @PostMapping
    int save(@Valid @RequestBody Verification entry) {
        int next = entry.revision() + 1;
        ObjectNode json = mapper.valueToTree(entry);
        String payload = mapper.writeValueAsString(json.put("revision", next));
        String search = String.join(" ", entry.typeNumber(), entry.title(), entry.number(),
                entry.modification(), entry.owner(), entry.metrologist());
        Object[] values = {next, entry.verifiedOn(), entry.kind(), entry.suitable(), search, payload, entry.id()};
        if (entry.revision() == 0) {
            try {
                jdbc.sql("""
                        INSERT INTO verifications (revision, verified_on, kind, suitable, search_text, payload, id)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """).params(values).update();
                return next;
            } catch (DuplicateKeyException ex) {
                return checkRetry(entry.id(), payload, next);
            }
        }
        int changed = jdbc.sql("""
                UPDATE verifications SET revision=?, verified_on=?, kind=?, suitable=?, search_text=?, payload=?
                WHERE id=? AND revision=?
                """).params(values).param(entry.revision()).update();
        return changed == 1 ? next : checkRetry(entry.id(), payload, next);
    }

    private int checkRetry(UUID id, String payload, int next) {
        String stored = jdbc.sql("SELECT payload FROM verifications WHERE id=?")
                .param(id).query(String.class).optional().orElse("");
        if (payload.equals(stored)) {
            return next;
        }
        throw new ResponseStatusException(HttpStatus.CONFLICT);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    String invalid(MethodArgumentNotValidException ex) {
        var error = ex.getBindingResult().getFieldError();
        if (error != null && "AssertTrue".equals(error.getCode())) {
            return error.getDefaultMessage();
        }
        return "Проверьте обязательные поля, длину строк и формат значений.";
    }
}
