-- Only accounts explicitly created by the isolated browser pilot have credentials.
-- Imports and provisioned IDs cannot be claimed through self-registration.
CREATE TABLE local_credentials (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 access_hash TEXT NOT NULL CHECK(length(access_hash)=64),
 recovery_hash TEXT NOT NULL CHECK(length(recovery_hash)=64 AND recovery_hash<>access_hash)
) STRICT;
CREATE TABLE archived_spaces (
 space_id TEXT PRIMARY KEY NOT NULL REFERENCES spaces(id) ON DELETE CASCADE
) STRICT;
