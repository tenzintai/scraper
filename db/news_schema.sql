-- Run once in the Supabase SQL Editor (paste the contents, then Run).
-- Safe to run again; it only creates what's missing.

CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- fast "contains" search on headlines

CREATE TABLE IF NOT EXISTS articles (
    id            BIGSERIAL PRIMARY KEY,
    source        TEXT        NOT NULL,
    title         TEXT        NOT NULL,
    url           TEXT        NOT NULL UNIQUE,
    summary       TEXT,
    author        TEXT,
    published_at  TIMESTAMPTZ,
    feed_url      TEXT,
    first_seen    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS articles_first_seen_idx ON articles (first_seen DESC);
CREATE INDEX IF NOT EXISTS articles_source_idx     ON articles (source, first_seen DESC);
CREATE INDEX IF NOT EXISTS articles_title_trgm_idx ON articles USING gin (title gin_trgm_ops);

CREATE TABLE IF NOT EXISTS keywords (
    id          BIGSERIAL PRIMARY KEY,
    keyword     TEXT        NOT NULL UNIQUE,
    active      BOOLEAN     NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS feed_status (
    feed_url              TEXT PRIMARY KEY,
    source                TEXT        NOT NULL,
    last_checked          TIMESTAMPTZ,
    last_ok               TIMESTAMPTZ,
    last_items            INT         NOT NULL DEFAULT 0,
    last_error            TEXT,
    consecutive_failures  INT         NOT NULL DEFAULT 0
);

ALTER TABLE articles ADD COLUMN IF NOT EXISTS matched_keywords TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS articles_keywords_idx ON articles USING gin (matched_keywords);
ALTER TABLE articles ADD COLUMN IF NOT EXISTS content TEXT;
