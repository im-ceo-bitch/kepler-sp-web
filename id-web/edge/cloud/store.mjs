import { AuthError, equal, forbidden, now, randomToken, unauthorized } from './providers.mjs';

export const sessionLifetime = 24 * 60 * 60;
const freshLifetime = 5 * 60;
const schema = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, handle TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS methods (
    provider TEXT NOT NULL, subject TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES accounts(id),
    created_at INTEGER NOT NULL, last_used INTEGER,
    PRIMARY KEY (provider, subject), UNIQUE (account_id, provider)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, account_id TEXT NOT NULL REFERENCES accounts(id),
    provider TEXT NOT NULL, authenticated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS account_sessions ON sessions (account_id, expires_at)',
  'CREATE INDEX IF NOT EXISTS session_expiry ON sessions (expires_at)',
  `CREATE TABLE IF NOT EXISTS flows (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, purpose TEXT NOT NULL, proof_hash TEXT NOT NULL,
    session_hash TEXT, expires_at INTEGER NOT NULL, data TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS flow_expiry ON flows (expires_at)',
  'CREATE INDEX IF NOT EXISTS flow_proof ON flows (proof_hash, purpose, provider)',
  `CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT`,
  'CREATE INDEX IF NOT EXISTS limit_expiry ON limits (expires_at)',
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id), event TEXT NOT NULL, created_at INTEGER NOT NULL
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS account_events ON events (account_id, id)',
  `CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES accounts(id), slug TEXT NOT NULL,
    is_default INTEGER NOT NULL, archived INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1,
    content TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'private',
    public_content TEXT, public_version INTEGER, public_visibility TEXT,
    UNIQUE (owner_id, slug)
  ) STRICT`,
  'CREATE UNIQUE INDEX IF NOT EXISTS default_space ON spaces (owner_id) WHERE is_default=1',
  `CREATE TABLE IF NOT EXISTS members (
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id), edit INTEGER NOT NULL, publish INTEGER NOT NULL,
    PRIMARY KEY (space_id, account_id)
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS account_memberships ON members (account_id, space_id)',
  `CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    label TEXT NOT NULL, created_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS space_cards ON cards (space_id, created_at)',
  `CREATE TABLE IF NOT EXISTS signing_requests (
    id TEXT PRIMARY KEY, sender_id TEXT NOT NULL REFERENCES accounts(id), recipient_id TEXT NOT NULL REFERENCES accounts(id),
    label TEXT NOT NULL, digest TEXT NOT NULL, bytes INTEGER NOT NULL,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending', receipt_id TEXT
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS signing_sender ON signing_requests (sender_id, created_at)',
  'CREATE INDEX IF NOT EXISTS signing_recipient ON signing_requests (recipient_id, created_at)',
  `CREATE TABLE IF NOT EXISTS receipts (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES accounts(id), space_id TEXT REFERENCES spaces(id) ON DELETE CASCADE,
    request_id TEXT REFERENCES signing_requests(id) ON DELETE SET NULL, label TEXT NOT NULL, proof TEXT NOT NULL,
    expires_at INTEGER NOT NULL, signature TEXT, revoked_at INTEGER
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS receipt_owner ON receipts (owner_id, expires_at)',
  'CREATE INDEX IF NOT EXISTS receipt_request ON receipts (request_id)',
  `CREATE TABLE IF NOT EXISTS studio_assets (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    body BLOB NOT NULL, staged_until INTEGER NOT NULL
  ) STRICT`,
  'CREATE INDEX IF NOT EXISTS studio_space ON studio_assets (space_id)',
  'CREATE INDEX IF NOT EXISTS studio_expiry ON studio_assets (staged_until)'
];

export const conflict = () => new AuthError(409, 'conflict');
export const missing = () => new AuthError(404, 'unavailable');
export const limited = () => new AuthError(429, 'rate_limited');
export const stepUp = () => new AuthError(403, 'step_up_required');

export class IdentityStore {
  constructor(storage) {
    this.storage = storage;
    this.sql = storage.sql;
    this.transaction(() => {
      for (const statement of schema) this.exec(statement);
    });
  }

  exec(statement, ...args) { return this.sql.exec(statement, ...args); }
  all(statement, ...args) { return this.exec(statement, ...args).toArray(); }
  row(statement, ...args) { return this.all(statement, ...args)[0]; }
  transaction(fn) { return this.storage.transactionSync(fn); }

  sweep(timestamp) {
    this.transaction(() => {
      this.exec('DELETE FROM limits WHERE expires_at<=?', timestamp);
      this.exec('DELETE FROM flows WHERE expires_at<=?', timestamp);
      this.exec('DELETE FROM sessions WHERE expires_at<=?', timestamp);
      this.exec('DELETE FROM receipts WHERE signature IS NULL AND expires_at<=?', timestamp);
      this.sweepAssets(timestamp);
    });
  }

  sweepAssets(timestamp) {
    this.exec(`DELETE FROM studio_assets AS a WHERE staged_until<=? AND NOT EXISTS (
      SELECT 1 FROM spaces s, json_tree(s.content, '$.studio') j
      WHERE s.id=a.space_id AND j.key IN ('avatar','coverImage','backgroundImage','image') AND j.atom=a.id
    ) AND NOT EXISTS (
      SELECT 1 FROM spaces s, json_tree(s.public_content, '$.studio') j
      WHERE s.id=a.space_id AND j.key IN ('avatar','coverImage','backgroundImage','image') AND j.atom=a.id
    )`, timestamp);
  }

  budget(key, maximum, period, timestamp, rolling = false) {
    const entry = this.row('SELECT count, expires_at FROM limits WHERE key=?', key);
    const active = entry && entry.expires_at > timestamp;
    if (active && entry.count >= maximum) throw limited();
    const expiry = active ? entry.expires_at : rolling ? timestamp + period : (Math.floor(timestamp / period) + 1) * period;
    this.exec('INSERT INTO limits VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET count=excluded.count,expires_at=excluded.expires_at',
      key, active ? entry.count + 1 : 1, expiry);
  }

  reserveFlow(flow) {
    this.transaction(() => {
      if (flow.sessionHash) this.assertFresh(flow.sessionHash);
      const timestamp = now();
      this.budget('start:global', 250, 60, timestamp);
      this.budget('start:ip:' + flow.ip, 20, 300, timestamp);
      if (flow.addressLimit) {
        this.budget('delivery:global:hour', 25, 3600, timestamp);
        this.budget('delivery:global:day', 75, 86400, timestamp, true);
        this.budget('delivery:ip:' + flow.ip, 8, 3600, timestamp, true);
        this.budget('delivery:address:' + flow.addressLimit, 5, 86400, timestamp, true);
        this.budget('resend:address:' + flow.addressLimit, 1, 60, timestamp, true);
      }
      this.writeFlow({ ...flow, expiresAt: timestamp + 300 });
    });
  }

  writeFlow(flow) {
    this.exec('INSERT INTO flows (id,provider,purpose,proof_hash,session_hash,expires_at,data) VALUES (?,?,?,?,?,?,?)',
      flow.id, flow.provider, flow.purpose, flow.proofHash, flow.sessionHash, flow.expiresAt, JSON.stringify(flow.data));
  }

  revokeFlow(id) { this.exec('DELETE FROM flows WHERE id=?', id); }

  supersedeCodes({ id, proofHash, purpose, sessionHash }) {
    this.exec("DELETE FROM flows WHERE proof_hash=? AND purpose=? AND provider='email' AND session_hash IS ? AND id<>?",
      proofHash, purpose, sessionHash, id);
  }

  consumeProof({ id, provider, purpose, proofHash, sessionHash, digest, ip }) {
    return this.transaction(() => {
      const timestamp = now();
      this.budget('finish:ip:' + ip, 40, 300, timestamp);
      const flow = this.row('SELECT * FROM flows WHERE id=? AND expires_at>?', id, timestamp);
      if (!flow || flow.provider !== provider || flow.purpose !== purpose ||
          flow.session_hash !== sessionHash || !equal(flow.proof_hash, proofHash)) return null;
      if (sessionHash) this.assertFresh(sessionHash);
      const data = JSON.parse(flow.data);
      if (provider === 'email' && !equal(data.digest, digest)) {
        if (flow.attempts + 1 >= 5) this.revokeFlow(id);
        else this.exec('UPDATE flows SET attempts=attempts+1 WHERE id=?', id);
        return null;
      }
      this.revokeFlow(id);
      return data;
    });
  }

  settle({ provider, subject, sessionHash, proofHash, newSession }) {
    return this.transaction(() => {
      const timestamp = now();
      const owner = this.row('SELECT account_id FROM methods WHERE provider=? AND subject=?', provider, subject);
      if (sessionHash) {
        const current = this.assertFresh(sessionHash);
        if (owner && owner.account_id !== current.account_id) throw conflict();
        const existing = this.row('SELECT subject FROM methods WHERE account_id=? AND provider=?', current.account_id, provider);
        if (existing && existing.subject !== subject) throw conflict();
        if (!existing) {
          this.addMethod(provider, subject, current.account_id, timestamp);
          this.event(current.account_id, 'method_linked', timestamp);
        }
        return { linked: true };
      }
      if (owner) {
        const account = this.row('SELECT id,handle FROM accounts WHERE id=? AND enabled=1', owner.account_id);
        if (!account) throw unauthorized();
        this.exec('UPDATE methods SET last_used=? WHERE provider=? AND subject=?', timestamp, provider, subject);
        this.event(account.id, 'provider_login', timestamp);
        this.issue(account.id, provider, newSession, timestamp);
        return account;
      }
      const ticket = randomToken();
      this.writeFlow({ id: ticket, provider, purpose: 'create', proofHash, sessionHash: null,
        expiresAt: timestamp + 600, data: { subject } });
      return { needsAccount: true, ticket, expiresIn: 600 };
    });
  }

  addMethod(provider, subject, account, timestamp) {
    this.exec('INSERT INTO methods VALUES (?,?,?,?,?)', provider, subject, account, timestamp, timestamp);
  }

  create({ ticket, proofHash, handle, title, newSession }) {
    return this.transaction(() => {
      const timestamp = now();
      const flow = this.row("SELECT * FROM flows WHERE id=? AND purpose='create' AND expires_at>?", ticket, timestamp);
      if (!flow || !equal(flow.proof_hash, proofHash)) throw unauthorized();
      const { subject } = JSON.parse(flow.data);
      if (this.row('SELECT 1 FROM accounts WHERE handle=?', handle) || this.row(
        'SELECT 1 FROM methods WHERE provider=? AND subject=?', flow.provider, subject)) throw conflict();
      const id = randomToken();
      this.exec('INSERT INTO accounts (id,handle) VALUES (?,?)', id, handle);
      this.addMethod(flow.provider, subject, id, timestamp);
      this.exec('INSERT INTO spaces (id,owner_id,slug,is_default,content) VALUES (?,?,?,?,?)',
        randomToken(), id, 'personal', 1, JSON.stringify({ title, kind: 'personal', template: 'Executive' }));
      this.issue(id, flow.provider, newSession, timestamp);
      this.event(id, 'provider_account_created', timestamp);
      this.revokeFlow(ticket);
      return { id, handle };
    });
  }

  issue(account, provider, session, timestamp, expiresAt = timestamp + sessionLifetime) {
    this.exec('INSERT INTO sessions VALUES (?,?,?,?,?,?)', session.hash, session.id,
      account, provider, timestamp, expiresAt);
    this.exec(`DELETE FROM sessions WHERE account_id=? AND token_hash<>? AND token_hash IN (
      SELECT token_hash FROM sessions WHERE account_id=? AND token_hash<>?
      ORDER BY expires_at DESC, rowid DESC LIMIT -1 OFFSET 19)`, account, session.hash, account, session.hash);
  }

  session(tokenHash) {
    const session = this.row(`SELECT s.*, a.handle FROM sessions s JOIN accounts a ON s.account_id=a.id
      WHERE s.token_hash=? AND s.expires_at>? AND a.enabled=1`, tokenHash, now());
    if (!session) throw unauthorized();
    return session;
  }

  assertFresh(tokenHash) {
    const session = this.session(tokenHash);
    if (now() - session.authenticated_at >= freshLifetime) throw stepUp();
    return session;
  }

  rotate(current, replacement) {
    this.transaction(() => {
      const live = this.session(current.token_hash);
      this.exec('DELETE FROM sessions WHERE token_hash=?', live.token_hash);
      this.issue(live.account_id, live.provider, replacement, live.authenticated_at, live.expires_at);
    });
  }

  event(account, event, timestamp = now()) {
    this.exec('INSERT INTO events (account_id,event,created_at) VALUES (?,?,?)', account, event, timestamp);
    this.exec(`DELETE FROM events WHERE account_id=? AND id IN (
      SELECT id FROM events WHERE account_id=? ORDER BY id DESC LIMIT -1 OFFSET 30)`, account, account);
  }

  revoke(current, type, key) {
    this.transaction(() => {
      const live = type === 'logout' ? this.session(current.token_hash) : this.assertFresh(current.token_hash);
      const account = live.account_id;
      if (type === 'logout') this.exec('DELETE FROM sessions WHERE token_hash=?', live.token_hash);
      if (type === 'logout-all') this.exec('DELETE FROM sessions WHERE account_id=?', account);
      if (type === 'session') {
        if (!this.exec('DELETE FROM sessions WHERE account_id=? AND id=? AND token_hash<>?',
          account, key, live.token_hash).rowsWritten) throw missing();
        this.event(account, 'session_revoked');
      }
      if (type === 'method') {
        const { count } = this.row('SELECT count(*) AS count FROM methods WHERE account_id=?', account);
        if (count <= 1 || live.provider === key) throw conflict();
        if (!this.exec('DELETE FROM methods WHERE account_id=? AND provider=?', account, key).rowsWritten) throw missing();
        this.exec('DELETE FROM sessions WHERE account_id=? AND provider=?', account, key);
        this.event(account, 'method_unlinked');
      }
      if (type === 'delete') {
        if (live.handle !== key) throw forbidden();
        this.exec('DELETE FROM methods WHERE account_id=?', account);
        this.exec('DELETE FROM sessions WHERE account_id=?', account);
        this.exec('DELETE FROM flows WHERE session_hash=?', live.token_hash);
        this.exec('DELETE FROM events WHERE account_id=?', account);
        this.exec('DELETE FROM receipts WHERE owner_id=?', account);
        this.exec('DELETE FROM signing_requests WHERE sender_id=? OR recipient_id=?', account, account);
        this.exec('DELETE FROM members WHERE account_id=?', account);
        this.exec('DELETE FROM spaces WHERE owner_id=?', account);
        // Keep the immutable Account ID and reserved handle so old links cannot be taken over.
        this.exec('UPDATE accounts SET enabled=0 WHERE id=?', account);
      }
    });
  }

  profile(session) {
    const personal = this.row('SELECT id FROM spaces WHERE owner_id=? AND is_default=1', session.account_id);
    return {
      accountId: session.account_id, handle: session.handle, passkey: false, legacyCredentials: false,
      identityOwnership: 'unbound', ed25519PublicKey: null, chainStatus: 'not_connected',
      chainNameConfirmed: false, localNameReserved: true, personalSpaceId: personal?.id || null,
      trustedConnection: false, messaging: 'not_connected', freshPasskey: false, genesisComplete: false
    };
  }

  security(session) {
    const account = session.account_id;
    const sessions = this.all('SELECT * FROM sessions WHERE account_id=? AND expires_at>? ORDER BY expires_at DESC', account, now());
    return {
      profile: this.profile(session), passkeys: [],
      sessions: sessions.map(row => ({
        id: row.id, method: row.provider, channel: 'web', authenticatedAt: row.authenticated_at,
        expiresAt: row.expires_at, current: row.token_hash === session.token_hash
      })),
      methods: this.all('SELECT provider,created_at AS createdAt,last_used AS lastUsed FROM methods WHERE account_id=? ORDER BY created_at', account),
      events: this.all('SELECT event,created_at AS createdAt FROM events WHERE account_id=? ORDER BY id DESC LIMIT 30', account)
    };
  }
}
