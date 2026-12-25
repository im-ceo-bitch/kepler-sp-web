CREATE TABLE accounts (
 id TEXT PRIMARY KEY NOT NULL,
 handle TEXT NOT NULL UNIQUE,
 enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN(0,1))
) STRICT;
CREATE TABLE sessions (
 token_hash TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES accounts(id),
 csrf_hash TEXT NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE spaces (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES accounts(id),
 slug TEXT NOT NULL,
 is_default INTEGER NOT NULL CHECK(is_default IN(0,1)),
 UNIQUE(owner_id,slug)
) STRICT;
CREATE UNIQUE INDEX one_default ON spaces(owner_id) WHERE is_default=1;
CREATE TABLE space_members (
 space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES accounts(id),
 can_read INTEGER NOT NULL CHECK(can_read IN(0,1)),
 can_edit INTEGER NOT NULL CHECK(can_edit IN(0,1) AND can_edit<=can_read),
 can_publish INTEGER NOT NULL CHECK(can_publish IN(0,1) AND can_publish<=can_read),
 PRIMARY KEY(space_id,user_id)
) STRICT;
CREATE INDEX memberships_account ON space_members(user_id,space_id);
CREATE TABLE drafts (
 space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
 version INTEGER NOT NULL CHECK(version>=1),
 content TEXT NOT NULL CHECK(json_valid(content)),
 visibility TEXT NOT NULL CHECK(visibility IN('public','unlisted','private'))
) STRICT;
CREATE TABLE publications (
 space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
 version INTEGER NOT NULL CHECK(version>=1),
 content TEXT NOT NULL CHECK(json_valid(content)),
 visibility TEXT NOT NULL CHECK(visibility IN('public','unlisted','private'))
) STRICT;
CREATE TABLE media (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL REFERENCES accounts(id),
 body BLOB NOT NULL CHECK(length(body) BETWEEN 1 AND 2097152),
 expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX media_owner ON media(owner_id);
CREATE INDEX media_expiry ON media(expires_at);
CREATE TABLE jobs (
 kind TEXT PRIMARY KEY NOT NULL CHECK(kind IN('maintenance')),
 due INTEGER NOT NULL, runs INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO jobs(kind,due) VALUES('maintenance',0);
