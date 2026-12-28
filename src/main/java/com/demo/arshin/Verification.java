package com.demo.arshin;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public record Verification(
        @NotNull UUID id,
        @PositiveOrZero int revision,
        @NotBlank @Size(max = 32) String typeNumber,
        @NotNull @Size(max = 512) String title,
        @NotNull @Pattern(regexp = "factory|inventory") String numberKind,
        @NotBlank @Size(max = 128) String number,
        @NotBlank @Size(max = 128) String modification,
        @Min(1000) @Max(9999) Integer year,
        @NotNull @Size(max = 512) String owner,
        @NotBlank @Size(max = 128) String metrologist,
        @NotNull @Pattern(regexp = "[А-Я]{1,3}") String signCipher,
        @NotNull LocalDate verifiedOn,
        @NotNull @Min(1) @Max(2) Integer kind,
        @NotBlank @Size(max = 128) String document,
        @NotNull Boolean calibration,
        @NotNull Boolean suitable,
        Boolean signPass,
        Boolean signMi,
        @Pattern(regexp = "[0-9]{11}") String sticker,
        @Size(max = 1024) String reasons,
        @Positive Integer months,
        boolean primaryOnly,
        LocalDate validUntil,
        @NotNull List<@NotNull @Valid Sample> samples,
        @NotNull List<@NotNull @Valid Instrument> instruments,
        @NotBlank @Size(max = 128) String temperature,
        @NotBlank @Size(max = 128) String pressure,
        @NotBlank @Size(max = 128) String humidity,
        @Size(max = 1024) String notes
) {
    public record Sample(@NotBlank @Size(max = 128) String typeNumber,
                         @NotNull @Min(1000) @Max(9999) Integer year,
                         @Size(max = 128) String batch,
                         @Size(max = 1024) String characteristics) {}

    public record Instrument(@NotBlank @Size(max = 32) String typeNumber,
                             @NotNull @Pattern(regexp = "factory|inventory") String numberKind,
                             @NotBlank @Size(max = 128) String number) {}

    @JsonIgnore
    @AssertTrue(message = "Добавьте стандартный образец или применённое СИ")
    public boolean isEquipmentPresent() {
        return (samples != null && !samples.isEmpty()) || (instruments != null && !instruments.isEmpty());
    }

    @JsonIgnore
    @AssertTrue(message = "Проверьте результат, причину непригодности и срок действия")
    public boolean isResultConsistent() {
        if (!Boolean.TRUE.equals(suitable)) {
            return reasons != null && !reasons.isBlank() && validUntil == null && months == null
                    && !primaryOnly && signMi == null && signPass == null && sticker == null;
        }
        if (reasons != null || signPass == null || signMi == null) {
            return false;
        }
        if (primaryOnly) {
            return Integer.valueOf(1).equals(kind) && validUntil == null && months == null;
        }
        return verifiedOn != null && validUntil != null && !validUntil.isBefore(verifiedOn);
    }
}
