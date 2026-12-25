import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createWorker } from '../edge/worker.mjs';
import { createAuthApi } from '../edge/cloud/api.mjs';
import { authorizationUrl, exchange, ORIGIN, randomToken, verifyIdToken } from '../edge/cloud/providers.mjs';
import { IdentityStore } from '../edge/cloud/store.mjs';
import { generateKey, signProof, verifyReceipt } from '../src/core/signature.mjs';

const bits = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: Uint8Array.of(1,0,1), hash: 'SHA-256' };
const google = await crypto.subtle.generateKey(bits, true, ['sign','verify']);
const jwk = { ...await crypto.subtle.exportKey('jwk', google.publicKey), kid: 'local-test', alg: 'RS256', use: 'sig' };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function idToken(claims) {
  const unsigned = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode(claims);
  const signature = await crypto.subtle.sign(bits.name, google.privateKey, Buffer.from(unsigned));
  return unsigned + '.' + Buffer.from(signature).toString('base64url');
}

function fixture(t) {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  t.after(() => db.close());
  const store = new IdentityStore({
    sql: { exec(text, ...args) {
      const statement = db.prepare(text);
      if (statement.columns().length) return { toArray: () => statement.all(...args) };
      return { rowsWritten: Number(statement.run(...args).changes) };
    } },
    transactionSync(run) {
      db.exec('BEGIN');
      try { const result = run(); db.exec('COMMIT'); return result; }
      catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  });
  const messages = [];
  const env = {
    ID_LAUNCH_ENABLED: '1', ID_EDGE_AUTH_ENABLED: '1', ID_EMAIL_ENABLED: '1', ID_GOOGLE_ENABLED: '1',
    SPYDER_OTP_SECRET: randomToken(), SPYDER_RATE_SECRET: randomToken(), SPYDER_EMAIL_SUBJECT_SECRET: randomToken(),
    SPYDER_EMAIL_API_KEY: 'local-only', SPYDER_EMAIL_FROM: 'Spyder ID <test@example.test>',
    SPYDER_GOOGLE_CLIENT_ID: 'google-test-client', SPYDER_GOOGLE_CLIENT_SECRET: 'local-only',
    ID_SPYDER_BACKEND: { fetch: (url, init) => {
      assert.equal(url, 'https://api.spyder.ac/health');
      assert.deepEqual(init, { redirect: 'manual' });
      return Response.json({ status: 'ok' });
    } }
  };
  const states = new Map();
  env.ID_ACCOUNTS = { getByName: () => ({ fetch: request => entry(new Request(request)) }) };
  const entry = createAuthApi(store, env, async (url, init) => {
    assert.equal(init.redirect, 'manual');
    if (url === 'https://api.resend.com/emails') {
      messages.push(JSON.parse(init.body));
      return new Response('{}');
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      const expected = states.get(init.body.get('code'));
      assert.ok(expected);
      const digest = await crypto.subtle.digest('SHA-256', Buffer.from(init.body.get('code_verifier')));
      assert.equal(Buffer.from(digest).toString('base64url'), expected.params.get('code_challenge'));
      assert.equal(init.body.get('redirect_uri'), ORIGIN + '/auth/callback');
      assert.equal(init.body.get('client_id'), env.SPYDER_GOOGLE_CLIENT_ID);
      const timestamp = Math.floor(Date.now() / 1000);
      return Response.json({ id_token: await idToken({ iss: 'https://accounts.google.com', aud: env.SPYDER_GOOGLE_CLIENT_ID,
        nonce: expected.params.get('nonce'), sub: expected.subject, iat: timestamp, exp: timestamp+300,
        email: 'person@example.test' }) });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [jwk] });
    throw Error('Unexpected outbound request');
  });
  const worker = createWorker();
  function call(path, opts = {}) {
    const { method = 'GET', body, session, headers = {}, address = '203.0.113.9' } = opts;
    return worker.fetch(new Request(ORIGIN + path, { method, headers: {
      'cf-connecting-ip': address,
      ...(method === 'GET' ? {} : { origin: ORIGIN }),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(session ? { cookie: session.cookie, 'x-csrf-token': session.csrfToken } : {}),
      ...headers
    }, body: body ? JSON.stringify(body) : undefined }), env);
  }
  async function login(method, proof, extra = {}, session, address) {
    const purpose = session ? 'link' : 'login';
    const started = await call('/v1/identity/provider/' + method + '/start', {
      method: 'POST', body: { ...extra, browserProof: proof, purpose }, session, address
    });
    assert.equal(started.status, 200);
    const start = await started.json();
    let code;
    if (method === 'email') code = messages.at(-1).text.match(/\b[0-9]{6}\b/)[0];
    return { flowId: start.flowId, authorizationUrl: start.authorizationUrl, browserProof: proof, purpose, code };
  }
  const finish = (method, { authorizationUrl, ...body }, session, address) =>
    call('/v1/identity/provider/' + method + '/finish', { method: 'POST', body, session, address });

  async function saveSession(result) {
    assert.equal(result.status, 200);
    const cookie = result.headers.get('set-cookie');
    assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
    return { ...await result.json(), cookie: cookie.split(';')[0] };
  }
  async function register(ticket, proof, handle, title = handle) {
    return call('/v1/identity/provider/create', { method: 'POST', body: { ticket, browserProof: proof, handle, title } });
  }
  return { call, env, store, messages, login, finish, register, saveSession, states };
}

test('OTP requires browser proof, has an atomic attempt limit, expires, and never persists the delivered code or address', async t => {
  const f = fixture(t);
  const initial = await f.login('email', randomToken(), { email: 'person@example.test', locale: 'ru' });
  const stored = f.store.row('SELECT data,expires_at FROM flows WHERE id=?', initial.flowId);
  assert.match(f.messages[0].subject, /Код подтверждения/);
  assert.deepEqual(Object.keys(JSON.parse(stored.data)), ['subject', 'digest']);
  assert.ok(stored.expires_at <= Math.floor(Date.now()/1000) + 300);
  assert.equal(stored.data.includes('person@example.test'), false);
  const resend = () => f.call('/v1/identity/provider/email/start', { method: 'POST',
    body: { email: 'person@example.test', purpose: 'login', browserProof: initial.browserProof } });
  assert.equal((await resend()).status, 429);
  assert.equal((await f.finish('email', { ...initial, browserProof: randomToken() })).status, 401);
  assert.equal(f.store.row('SELECT attempts FROM flows WHERE id=?', initial.flowId).attempts, 0);
  const wrong = initial.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await f.finish('email', { ...initial, code: wrong })).status, 401);
  assert.equal(f.store.row('SELECT id FROM flows WHERE id=?', initial.flowId), undefined);
  assert.equal((await f.finish('email', initial)).status, 401);

  const expired = await f.login('email', randomToken(), { email: 'another@example.test' });
  f.store.exec('UPDATE flows SET expires_at=1 WHERE id=?', expired.flowId);
  assert.equal((await f.finish('email', expired)).status, 401);

  const retried = await f.login('email', randomToken(), { email: 'resend@example.test' });
  f.store.exec("UPDATE limits SET expires_at=1 WHERE key LIKE 'resend:address:%'");
  const retry = await f.login('email', retried.browserProof, { email: 'resend@example.test' });
  assert.equal((await f.finish('email', retried)).status, 401);
  const parallel = await Promise.all([f.finish('email', retry), f.finish('email', retry)]);
  assert.deepEqual(parallel.map(r=>r.status).sort(), [200,401]);
});

test('provider subjects stay separate, and attempts to link a method owned by another account fail', async t => {
  const f = fixture(t);
  const email = await f.login('email', randomToken(), { email: 'person@example.test' });
  const ticket = await (await f.finish('email', email)).json();
  const primary = await f.saveSession(await f.register(ticket.ticket, email.browserProof, 'river'));
  assert.equal((await f.register(ticket.ticket, email.browserProof, 'replay')).status, 401);
  const google = await f.login('google', randomToken());
  const parameters = new URL(google.authorizationUrl).searchParams;
  assert.equal(parameters.get('state'), google.flowId);
  assert.equal(parameters.get('code_challenge_method'), 'S256');
  f.states.set('google-code', { params: parameters, subject: 'independent-google-account' });
  google.code = 'google-code';
  const result = await (await f.finish('google', google)).json();
  assert.equal(result.needsAccount, true);
  assert.equal((await f.register(result.ticket, google.browserProof, 'river')).status, 409);
  const second = await f.saveSession(await f.register(result.ticket, google.browserProof, 'valley'));
  assert.notEqual(primary.userId, second.userId);
  assert.equal((await f.finish('google', google)).status, 401);

  const linked = await f.login('google', randomToken(), {}, primary);
  f.states.set('already-used', { params: new URL(linked.authorizationUrl).searchParams, subject: 'independent-google-account' });
  assert.equal((await f.finish('google', { ...linked, code: 'already-used' }, primary)).status, 409);
  const own = await f.login('google', randomToken(), {}, primary);
  f.states.set('owner-method', { params: new URL(own.authorizationUrl).searchParams, subject: 'owner-other-method' });
  assert.deepEqual(await (await f.finish('google', { ...own, code: 'owner-method' }, primary)).json(), { linked: true });
  const throughGoogle = await f.login('google', randomToken());
  f.states.set('owner-login', { params: new URL(throughGoogle.authorizationUrl).searchParams, subject: 'owner-other-method' });
  const repeat = await f.saveSession(await f.finish('google', { ...throughGoogle, code: 'owner-login' }));
  assert.equal(repeat.userId, primary.userId);
  f.store.exec('UPDATE sessions SET authenticated_at=1 WHERE account_id=?', primary.userId);
  assert.equal((await f.call('/v1/identity/provider/google/start', { method: 'POST', session: primary,
    body: { purpose: 'link', browserProof: randomToken() } })).status, 403);
});

test('session, Studio draft, publication, NFC and signature keep the existing browser API shapes', async t => {
  const f = fixture(t);
  assert.equal((await f.call('/status')).status, 200);
  const email = await f.login('email', randomToken(), { email: 'profile@example.test' });
  const ticket = await (await f.finish('email', email)).json();
  const session = await f.saveSession(await f.register(ticket.ticket, email.browserProof, 'mountain'));
  const [personal] = await (await f.call('/v1/spaces', { session })).json();
  assert.equal(personal.visibility, 'private');
  const path = '/v1/spaces/' + personal.spaceId;
  const content = { ...personal.content, title: 'Updated name', email: 'private@example.test',
    studio: { showContacts: false, sections: [{ kind: 'contact', title: 'Private', email: 'private@example.test' }] } };
  const save = { method: 'PUT', session, headers: { 'if-match': '"v1"' }, body: { content, visibility: 'public' } };
  assert.equal((await f.call(path + '/draft', { ...save, headers: { ...save.headers, origin:'https://example.test' } })).status, 403);
  assert.equal((await f.call(path + '/draft', { ...save, headers: { ...save.headers, 'x-csrf-token':'invalid' } })).status, 403);
  assert.equal((await f.call(path + '/draft', save)).status, 200);
  assert.equal((await f.call(path + '/draft', save)).status, 412);
  assert.equal((await f.call('/v1/public/mountain')).status, 404);
  assert.equal((await f.call(path + '/publish', { method:'POST', session, body:{ expectedVersion: 2 } })).status, 200);
  const publicProfile = await (await f.call('/v1/public/mountain')).json();
  assert.equal(publicProfile.content.title, 'Updated name');
  assert.equal(JSON.stringify(publicProfile).includes('private@example.test'), false);
  const card = await (await f.call(path + '/cards', { method:'POST', session, body:{ label:'Card' } })).json();
  assert.equal((await f.call('/v1/public/cards/' + card.id)).status, 200);
  const key = await generateKey();
  const digest = randomToken();
  const draft = await f.call('/v1/signatures', { method:'POST', session,
    body:{ label:'Document', digest, bytes:5, publicKey:key.publicKey } });
  assert.equal(draft.status, 201);
  const proof = await draft.json();
  const sig = await signProof(proof,key,{ handle:session.handle, digest, bytes:5, scope:'personal' });
  const signed = await f.call('/v1/signatures/'+proof.receiptId+'/complete', { method:'POST', session, body:{ signature:sig } });
  assert.equal(signed.status, 200);
  assert.ok(await verifyReceipt(await (await f.call('/v1/public/signatures/'+proof.receiptId)).json(), proof.receiptId));
  const rotated = await f.saveSession(await f.call('/v1/identity/session/refresh', { method:'POST', session }));
  assert.equal((await f.call('/v1/session', { session })).status, 401);
  assert.equal((await (await f.call('/v1/session', { session: rotated })).json()).userId, session.userId);
  assert.equal((await f.call(path + '/unpublish', { method:'POST', session:rotated, body:{ expectedVersion:2 } })).status, 204);
  assert.equal((await f.call('/v1/public/cards/' + card.id)).status, 404);
  assert.equal((await f.call('/v1/auth/logout', { method:'POST', session:rotated })).status, 204);
  assert.equal((await f.call('/v1/session', { session:rotated })).status, 401);
  f.store.exec("UPDATE limits SET expires_at=1 WHERE key LIKE 'resend:address:%'");
  const login = await f.login('email', randomToken(), { email: 'profile@example.test' });
  const restored = await f.saveSession(await f.finish('email', login));
  assert.equal(restored.userId, session.userId);
  assert.equal((await (await f.call(path + '/draft', { session:restored })).json()).draft.content.title, 'Updated name');
});

test('OIDC verifies signature and checks issuer, audience, expiry, nonce and authorized party', async () => {
  const timestamp = Math.floor(Date.now()/1000);
  const options = { provider:'google', client:'client', nonce:'expected', timestamp };
  const claims = { iss:'https://accounts.google.com', aud:'client', nonce:'expected', sub:'stable', iat:timestamp, exp:timestamp+120 };
  assert.equal(await verifyIdToken(await idToken(claims), [jwk], options), 'stable');
  for (const wrong of [{iss:'https://other.test'},{aud:'wrong'},{exp:timestamp},{nonce:'invalid'},{azp:'another-client'}]) {
    await assert.rejects(verifyIdToken(await idToken({...claims,...wrong}), [jwk], options), { status:401 });
  }
  const signed = await idToken(claims);
  const parts = signed.split('.');
  parts[1] = encode({ ...claims, sub:'altered' });
  await assert.rejects(verifyIdToken(parts.join('.'), [jwk], options), { status:401 });
});

test('Apple uses a code-only callback and signs a short-lived ES256 client secret', async () => {
  const pair = await crypto.subtle.generateKey({ name:'ECDSA', namedCurve:'P-256' }, true, ['sign','verify']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  const env = { SPYDER_APPLE_CLIENT_ID:'test.spyder.web', SPYDER_APPLE_TEAM_ID:'LOCALTEAM',
    SPYDER_APPLE_KEY_ID:'LOCALKEY', SPYDER_APPLE_PRIVATE_KEY:`-----BEGIN PRIVATE KEY-----\n${der}\n-----END PRIVATE KEY-----` };
  const state = randomToken(), nonce = randomToken();
  const url = new URL(await authorizationUrl(env, 'apple', state, nonce, randomToken()));
  assert.equal(url.origin, 'https://appleid.apple.com');
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(url.searchParams.get('nonce'), nonce);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('response_mode'), 'query');
  assert.equal(url.searchParams.has('scope'), false);
  const subject = await exchange(env, async (endpoint,{body}) => {
    if (endpoint.endsWith('/auth/keys')) return Response.json({keys:[jwk]});
    assert.equal(endpoint,'https://appleid.apple.com/auth/token');
    assert.equal(body.get('redirect_uri'),ORIGIN+'/auth/callback');
    const [header,payload,signature] = body.get('client_secret').split('.');
    const json = base => JSON.parse(Buffer.from(base,'base64url').toString());
    assert.deepEqual(json(header), {alg:'ES256',kid:'LOCALKEY'});
    const claims = json(payload);
    assert.deepEqual({iss:claims.iss,sub:claims.sub,aud:claims.aud},
      {iss:'LOCALTEAM',sub:'test.spyder.web',aud:'https://appleid.apple.com'});
    assert.equal(claims.exp-claims.iat,300);
    assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,
      Buffer.from(signature,'base64url'),Buffer.from(header+'.'+payload)));
    return Response.json({id_token:await idToken({iss:'https://appleid.apple.com',aud:'test.spyder.web',sub:'stable-apple',
      nonce,iat:claims.iat,exp:claims.exp})});
  }, 'apple', 'local-code', { nonce });
  assert.equal(subject, 'stable-apple');
});
