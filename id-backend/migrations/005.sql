-- Detached P-256 proof registry. Document bytes never enter this database.
CREATE TABLE signature_requests (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32),
 sender_id TEXT NOT NULL REFERENCES accounts(id),
 recipient_id TEXT NOT NULL REFERENCES accounts(id),
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
 digest TEXT NOT NULL CHECK(length(digest)=64),
 bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 52428800),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN('pending','closed','completed')),
 receipt_id TEXT,
 CHECK(sender_id<>recipient_id)
) STRICT;
CREATE INDEX signature_requests_sender ON signature_requests(sender_id);
CREATE INDEX signature_requests_recipient ON signature_requests(recipient_id);
CREATE TABLE signature_receipts (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=32),
 owner_id TEXT NOT NULL REFERENCES accounts(id),
 space_id TEXT REFERENCES spaces(id) ON DELETE CASCADE,
 request_id TEXT REFERENCES signature_requests(id) ON DELETE SET NULL,
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 120),
 proof TEXT NOT NULL CHECK(json_valid(proof)),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 signature TEXT CHECK(signature IS NULL OR length(signature)=128),
 revoked_at INTEGER
) STRICT;
CREATE INDEX signature_receipts_owner ON signature_receipts(owner_id);
CREATE INDEX signature_receipts_request ON signature_receipts(request_id);
