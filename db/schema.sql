-- Run once in the Neon SQL editor or Supabase SQL editor.

CREATE TABLE IF NOT EXISTS items (
    id            BIGSERIAL PRIMARY KEY,
    source        TEXT        NOT NULL,              -- spider name
    url           TEXT        NOT NULL UNIQUE,
    title         TEXT        NOT NULL,
    price         NUMERIC(12,2),
    in_stock      BOOLEAN,
    data          JSONB       NOT NULL DEFAULT '{}', -- any extra fields
    first_seen    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS price_history (
    id          BIGSERIAL PRIMARY KEY,
    item_id     BIGINT      NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    price       NUMERIC(12,2),
    in_stock    BOOLEAN,
    scraped_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_history_item_idx ON price_history (item_id, scraped_at DESC);

CREATE TABLE IF NOT EXISTS events (
    id          BIGSERIAL PRIMARY KEY,
    item_id     BIGINT      REFERENCES items(id) ON DELETE CASCADE,
    kind        TEXT        NOT NULL,   -- new_item | price_drop | price_rise | back_in_stock | out_of_stock
    old_value   TEXT,
    new_value   TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_created_idx ON events (created_at DESC);

CREATE TABLE IF NOT EXISTS runs (
    id            BIGSERIAL PRIMARY KEY,
    spider        TEXT        NOT NULL,
    started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at   TIMESTAMPTZ,
    status        TEXT        NOT NULL DEFAULT 'running',  -- running | finished | failed
    items_scraped INT         NOT NULL DEFAULT 0,
    new_items     INT         NOT NULL DEFAULT 0,
    changes       INT         NOT NULL DEFAULT 0,
    errors        INT         NOT NULL DEFAULT 0
);
