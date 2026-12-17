-- Run once in the Supabase SQL Editor (paste the contents, then Run).
-- Safe to run again.

-- 1. Remember which keywords each article matched (used by the dashboard filter + export)
ALTER TABLE articles ADD COLUMN IF NOT EXISTS matched_keywords TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS articles_keywords_idx ON articles USING gin (matched_keywords);

-- 1b. Full article text (HTML) when the feed provides it, for the export
ALTER TABLE articles ADD COLUMN IF NOT EXISTS content TEXT;

-- 2. Your keywords. Whole words, capitals ignored. A * at the end means "any ending".
INSERT INTO keywords (keyword) VALUES
  ('Tibet'), ('Tibetan'), ('Lhasa'), ('Xizang'), ('Himalaya*'), ('Amdo'),
  ('Shigatse'), ('U-Tsang'), ('Kham'), ('Losar'), ('Dalai Lama'), ('Panchen Lama'),
  ('Buddha'), ('Potala'), ('China')
ON CONFLICT (keyword) DO NOTHING;
