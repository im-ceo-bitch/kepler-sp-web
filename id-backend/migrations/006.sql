-- One immutable account ID. Existing accounts, spaces and signatures remain untouched.
CREATE TABLE universal_identities (
 account_id TEXT PRIMARY KEY REFERENCES accounts(id),
 webauthn_handle TEXT NOT NULL UNIQUE CHECK(length(webauthn_handle)=36),
 created_at INTEGER NOT NULL,
 ed25519_key TEXT UNIQUE CHECK(ed25519_key IS NULL OR length(ed25519_key)=64),
 key_bound_at INTEGER
) STRICT;
CREATE TABLE identity_passkeys (
 id TEXT PRIMARY KEY NOT NULL,
 account_id TEXT NOT NULL REFERENCES accounts(id),
 credential TEXT NOT NULL CHECK(json_valid(credential)),
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
 created_at INTEGER NOT NULL, last_used INTEGER,
 revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN(0,1))
) STRICT;
CREATE INDEX identity_passkeys_account ON identity_passkeys(account_id);
CREATE TABLE identity_sessions (
 token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
 id TEXT UNIQUE NOT NULL CHECK(length(id)=32),
 method TEXT NOT NULL, channel TEXT NOT NULL CHECK(channel IN('web','native')),
 authenticated_at INTEGER NOT NULL, credential_id TEXT
) STRICT;
CREATE TABLE identity_flows (
 id TEXT PRIMARY KEY NOT NULL CHECK(length(id)=64),
 kind TEXT NOT NULL, account_id TEXT REFERENCES accounts(id),
 session_hash TEXT, channel TEXT NOT NULL CHECK(channel IN('web','native')),
 data TEXT NOT NULL CHECK(json_valid(data)), expires_at INTEGER NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX identity_flows_expiry ON identity_flows(expires_at);
CREATE TABLE identity_methods (
 provider TEXT NOT NULL CHECK(provider IN('google','apple','email')),
 subject TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id),
 created_at INTEGER NOT NULL, last_used INTEGER,
 PRIMARY KEY(provider,subject)
) STRICT;
CREATE INDEX identity_methods_account ON identity_methods(account_id);
CREATE TABLE identity_events (
 id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
 event TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX identity_events_account ON identity_events(account_id,created_at);
CREATE TABLE identity_otp_limits (
 address_hash TEXT PRIMARY KEY, sent_at INTEGER NOT NULL, count INTEGER NOT NULL
) STRICT;
