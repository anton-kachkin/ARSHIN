CREATE TABLE IF NOT EXISTS verifications (
    id UUID PRIMARY KEY,
    revision INTEGER NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL,
    verified_on DATE NOT NULL,
    kind INTEGER NOT NULL,
    suitable BOOLEAN NOT NULL,
    search_text VARCHAR NOT NULL,
    payload CLOB NOT NULL
);

CREATE INDEX IF NOT EXISTS verifications_by_date ON verifications (verified_on DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS directory_entries (
    id UUID PRIMARY KEY,
    category VARCHAR(24) NOT NULL,
    revision INTEGER NOT NULL,
    payload CLOB NOT NULL
);

CREATE TABLE IF NOT EXISTS instrument_types (
    source VARCHAR NOT NULL,
    registry_number VARCHAR(32) NOT NULL,
    checked_at TIMESTAMP WITH TIME ZONE NOT NULL,
    retry_after TIMESTAMP WITH TIME ZONE,
    payload CLOB NOT NULL,
    PRIMARY KEY (source, registry_number)
);
