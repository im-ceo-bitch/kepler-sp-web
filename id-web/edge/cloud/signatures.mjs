import { isHandle } from '../../src/core/preview.mjs';
import { canonical, commitment, maxDocumentBytes, receiptId, unhex, verifyReceipt } from '../../src/core/signature.mjs';
import { invalid, now, randomToken, tokenPattern } from './providers.mjs';
import { conflict, limited, missing } from './store.mjs';

const receiptRoute = /^\/v1\/(public\/)?signatures\/([0-9a-f]{32})(\/complete)?$/;
const requestRoute = /^\/v1\/signature\/requests(?:\/([0-9a-f]{32}))?$/;
const requestQuery = `SELECT r.id,a.handle AS sender,b.handle AS recipient,r.label,r.digest,r.bytes,
  r.created_at AS createdAt,r.expires_at AS expiresAt,
  CASE WHEN r.state='pending' AND r.expires_at<=unixepoch() THEN 'expired' ELSE r.state END AS state,
  r.receipt_id AS receiptId FROM signing_requests r
  JOIN accounts a ON a.id=r.sender_id AND a.enabled=1 JOIN accounts b ON b.id=r.recipient_id AND b.enabled=1`;

function labelOf({ label, digest, bytes }) {
  if (typeof label !== 'string' || !label.trim() || Array.from(label.trim()).length > 120 ||
      /[\x00-\x1f\x7f-\x9f]/.test(label) || typeof digest !== 'string' || !tokenPattern.test(digest) ||
      !Number.isInteger(bytes) || bytes < 1 || bytes > maxDocumentBytes) throw invalid();
  return label.trim();
}

function business(store, owner, space) {
  if (!space) return { business: null, space: null };
  const row = store.row(`SELECT slug,public_content FROM spaces WHERE id=? AND owner_id=?
    AND archived=0 AND public_visibility IN ('public','unlisted')`, space, owner);
  const content = row && JSON.parse(row.public_content);
  if (content?.kind !== 'business') throw missing();
  return { business: content.title, space: row.slug };
}

function pendingRequest(store, id, account, digest, bytes) {
  if (id && !store.row(`SELECT 1 FROM signing_requests r JOIN accounts a ON a.id=r.sender_id AND a.enabled=1
    WHERE r.id=? AND r.recipient_id=? AND r.digest=? AND r.bytes=? AND r.state='pending' AND r.expires_at>?`,
  id, account, digest, bytes, now())) throw missing();
}

async function verified(row, id, signature = row.signature, error = missing) {
  try {
    const proof = JSON.parse(row.proof);
    const result = { proof, signature, revokedAt: row.revoked_at, identity: 'local-account', anchor: 'not-anchored',
      commitment: await commitment(proof, signature) };
    if (!await verifyReceipt(result, id)) throw error();
    return result;
  } catch {
    throw error();
  }
}

export async function publicSignature(store, path) {
  const match = receiptRoute.exec(path);
  if (!match?.[1] || match[3]) throw missing();
  const row = store.row(`SELECT r.* FROM receipts r JOIN accounts a ON a.id=r.owner_id AND a.enabled=1
    WHERE r.id=? AND r.signature IS NOT NULL`, match[2]);
  if (!row) throw missing();
  const result = await verified(row, match[2]);
  const live = store.row(`SELECT r.revoked_at FROM receipts r JOIN accounts a ON a.id=r.owner_id AND a.enabled=1
    WHERE r.id=? AND r.signature=?`, match[2], row.signature);
  if (!live) throw missing();
  return Response.json({ ...result, revokedAt: live.revoked_at });
}

export async function signatureApi(store, request, session, ctx) {
  const { method, path, jsonBody, object, response, empty } = ctx;
  const account = session.account_id;
  const transaction = (handler, fresh = false) => store.transaction(() => {
    if (fresh) store.assertFresh(session.token_hash);
    else store.session(session.token_hash);
    return handler();
  });

  if (path === '/v1/signatures' && method === 'GET') {
    const rows = store.all('SELECT * FROM receipts WHERE owner_id=? AND signature IS NOT NULL ORDER BY expires_at DESC,id', account);
    const results = [];
    for (const row of rows) results.push({ label: row.label, ...await verified(row, row.id) });
    store.session(session.token_hash);
    return response(results);
  }
  if (path === '/v1/signatures' && method === 'POST') {
    const input = object(await jsonBody(request), ['label','digest','bytes','publicKey','spaceId','requestId'],
      ['label','digest','bytes','publicKey']);
    const label = labelOf(input);
    if ((input.requestId != null && !receiptId(input.requestId)) ||
        (input.spaceId != null && (typeof input.spaceId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.spaceId)))) throw invalid();
    try {
      await crypto.subtle.importKey('raw', unhex(input.publicKey, 65), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    } catch {
      throw invalid();
    }
    return transaction(() => {
      const createdAt = now();
      store.exec('DELETE FROM receipts WHERE owner_id=? AND signature IS NULL AND expires_at<=?', account, createdAt);
      const counts = store.row('SELECT count(*) AS total,coalesce(sum(signature IS NULL),0) AS pending FROM receipts WHERE owner_id=?', account);
      if (counts.total >= 128 || counts.pending >= 8) throw limited();
      pendingRequest(store, input.requestId, account, input.digest, input.bytes);
      const proof = { protocol: 'spyder-signature-v1', receiptId: randomToken().slice(0,32), handle: session.handle,
        scope: input.spaceId ? 'business' : 'personal', ...business(store, account, input.spaceId),
        digest: input.digest, publicKey: input.publicKey, bytes: input.bytes, createdAt };
      try { canonical(proof); } catch { throw invalid(); }
      store.exec('INSERT INTO receipts (id,owner_id,space_id,request_id,label,proof,expires_at) VALUES (?,?,?,?,?,?,?)',
        proof.receiptId, account, input.spaceId ?? null, input.requestId ?? null, label, JSON.stringify(proof), createdAt + 600);
      return response(proof, 201);
    }, true);
  }

  const match = receiptRoute.exec(path);
  if (match && !match[1]) {
    const [, , id, complete] = match;
    if (complete && method === 'POST') {
      const { signature } = object(await jsonBody(request), ['signature']);
      const row = store.row('SELECT * FROM receipts WHERE id=? AND owner_id=?', id, account);
      if (!row) throw missing();
      const value = await verified(row, id, signature, invalid);
      return transaction(() => {
        const live = store.row('SELECT * FROM receipts WHERE id=? AND owner_id=?', id, account);
        if (!live || live.proof !== row.proof || live.revoked_at !== null) throw conflict();
        if (live.signature) {
          if (live.signature !== signature) throw conflict();
          return response(value);
        }
        if (live.expires_at <= now()) throw conflict();
        const current = business(store, account, live.space_id);
        if (current.space !== value.proof.space || current.business !== value.proof.business) throw conflict();
        pendingRequest(store, live.request_id, account, value.proof.digest, value.proof.bytes);
        if (live.request_id) store.exec("UPDATE signing_requests SET state='completed',receipt_id=? WHERE id=?", id, live.request_id);
        store.exec('UPDATE receipts SET signature=? WHERE id=?', signature, id);
        return response(value);
      }, true);
    }
    if (!complete && method === 'DELETE') return transaction(() => {
      if (!store.exec('UPDATE receipts SET revoked_at=coalesce(revoked_at,?) WHERE id=? AND owner_id=? AND signature IS NOT NULL',
        now(), id, account).rowsWritten) throw missing();
      return empty();
    }, true);
  }

  const signing = requestRoute.exec(path);
  if (!signing) throw missing();
  const id = signing[1];
  if (!id && method === 'GET') return response(store.all(requestQuery + `
    WHERE r.sender_id=? OR r.recipient_id=? ORDER BY (state='pending') DESC,r.created_at DESC,r.id LIMIT 256`, account, account));
  if (!id && method === 'POST') {
    const input = object(await jsonBody(request), ['recipient','label','digest','bytes']);
    const label = labelOf(input);
    if (!isHandle(input.recipient) || input.recipient === session.handle) throw invalid();
    return transaction(() => {
      const recipient = store.row('SELECT id FROM accounts WHERE handle=? AND enabled=1', input.recipient);
      if (!recipient) throw missing();
      const { count } = store.row('SELECT count(*) AS count FROM signing_requests WHERE sender_id=?', account);
      if (count >= 128) throw limited();
      const timestamp = now();
      for (const user of [account, recipient.id]) {
        const active = store.row(`SELECT count(*) AS count FROM signing_requests WHERE (sender_id=? OR recipient_id=?)
          AND state='pending' AND expires_at>?`, user, user, timestamp);
        if (active.count >= 20) throw limited();
      }
      const requestId = randomToken().slice(0, 32);
      store.exec(`INSERT INTO signing_requests (id,sender_id,recipient_id,label,digest,bytes,created_at,expires_at)
        VALUES (?,?,?,?,?,?,?,?)`, requestId, account, recipient.id, label, input.digest, input.bytes, timestamp, timestamp + 604800);
      return response(store.row(requestQuery + ' WHERE r.id=?', requestId), 201);
    });
  }
  if (id && method === 'DELETE') return transaction(() => {
    if (!store.exec(`UPDATE signing_requests SET state='closed' WHERE id=? AND state='pending'
      AND (sender_id=? OR recipient_id=?)`, id, account, account).rowsWritten) throw missing();
    return empty();
  });
  throw missing();
}
