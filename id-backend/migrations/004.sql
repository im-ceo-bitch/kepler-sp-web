-- Physical card links are opaque public routing identifiers, not login secrets.
CREATE TABLE card_links (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32),
 space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 60),
 created_at INTEGER NOT NULL,
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN(0,1))
) STRICT;
CREATE INDEX card_links_space ON card_links(space_id);
