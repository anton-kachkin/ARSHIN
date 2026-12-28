package com.demo.arshin;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/directory")
public class DirectoryController {
    private final JdbcClient jdbc;
    private final ObjectMapper mapper;

    public DirectoryController(JdbcClient jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    record Person(@NotBlank @Size(max = 128) String metrologist,
                  @NotNull @Pattern(regexp = "[А-Я]{1,3}") String signCipher) {}

    record Entry(@NotNull UUID id, @PositiveOrZero int revision,
                 @Size(max = 256) String title, @Valid Person person,
                 @Valid Verification.Sample sample, @Valid Verification.Instrument instrument) {
        @AssertTrue
        @JsonIgnore
        public boolean isSingleCategory() {
            return (person == null ? 0 : 1) + (sample == null ? 0 : 1) + (instrument == null ? 0 : 1) == 1;
        }

        String category() {
            if (person != null) return "person";
            return sample != null ? "sample" : "instrument";
        }
    }

    @GetMapping("/{category}")
    List<Entry> list(@PathVariable String category) {
        return jdbc.sql("SELECT payload FROM directory_entries WHERE category=?")
                .param(category).query((rs, i) -> mapper.readValue(rs.getString(1), Entry.class)).list();
    }

    @PostMapping
    Entry save(@RequestBody @Valid Entry entry) {
        Entry next = new Entry(entry.id(), entry.revision() + 1, entry.title(),
                entry.person(), entry.sample(), entry.instrument());
        String payload = mapper.writeValueAsString(next);
        if (entry.revision() == 0) {
            try {
                jdbc.sql("INSERT INTO directory_entries (id, category, revision, payload) VALUES (?, ?, 1, ?)")
                        .params(entry.id(), entry.category(), payload).update();
                return next;
            } catch (DuplicateKeyException ex) {
                throw new ResponseStatusException(HttpStatus.CONFLICT);
            }
        }
        int changed = jdbc.sql("""
                UPDATE directory_entries SET revision=?, payload=?
                WHERE id=? AND category=? AND revision=?
                """).params(next.revision(), payload, entry.id(), entry.category(), entry.revision()).update();
        if (changed == 0) throw new ResponseStatusException(HttpStatus.CONFLICT);
        return next;
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void remove(@PathVariable UUID id, @RequestParam int revision) {
        int changed = jdbc.sql("DELETE FROM directory_entries WHERE id=? AND revision=?")
                .params(id, revision).update();
        if (changed == 0) throw new ResponseStatusException(HttpStatus.CONFLICT);
    }
}
