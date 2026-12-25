-- Site artwork belongs to a space, independently of who uploaded it.
CREATE TABLE studio_assets (
 id TEXT PRIMARY KEY NOT NULL,
 space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 2097152),
 staged_until INTEGER NOT NULL
) STRICT;
CREATE INDEX studio_assets_space ON studio_assets(space_id);
CREATE INDEX studio_assets_expiry ON studio_assets(staged_until);
