import { isHandle } from '../../src/core/preview.mjs';
import { AuthError, ORIGIN, authorizationUrl, configured, emailAddress, equal, exchange, forbidden, hash,
  invalid, keyedHash, now, otpCode, providers, randomToken, readLimited, sendCode, tokenPattern,
  unauthorized, unavailable } from './providers.mjs';
import { sessionLifetime, missing } from './store.mjs';
import { publicSpace, workspace } from './spaces.mjs';
import { publicSignature, signatureApi } from './signatures.mjs';

const cookieName = '__Host-spyder_session';
const ident = /^[a-z0-9]{32}$/;
const credentialsRoute = /^\/v1\/identity\/provider\/(google|apple|email)\/(start|finish)$/;
const response = (data, status = 200, headers) => Response.json(data, { status, headers });
const empty = headers => new Response(null, { status: 204, headers });

function valueOfToken(value) {
  if (typeof value !== 'string' || !tokenPattern.test(value)) throw invalid();
  return value;
}
function cookieToken(headers) {
  const entries = (headers.get('cookie') || '').split(';').map(entry => entry.trim())
    .filter(entry => entry.startsWith(cookieName + '='));
  if (!entries.length) return null;
  const token = entries[0].slice(cookieName.length + 1);
  if (entries.length !== 1 || !tokenPattern.test(token)) throw unauthorized();
  return token;
}
function cookie(token, ttl) {
  return { 'set-cookie': cookieName + '=' + token + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + ttl };
}
const tokenHash = token => hash('spyder.web.session.v1:' + token);
const csrfFor = token => hash('spyder.web.csrf.v1:' + token);

async function newSession() {
  const token = randomToken();
  return { token, hash: await tokenHash(token), id: randomToken().slice(0, 32) };
}
async function sessionResponse(account, session, ttl = sessionLifetime) {
  return response({ userId: account.id, handle: account.handle, csrfToken: await csrfFor(session.token) },
    200, cookie(session.token, ttl));
}
function object(value, keys, required = keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key)) || required.some(key => !Object.hasOwn(value, key))) throw invalid();
  return value;
}
async function jsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    throw new AuthError(415, 'unsupported_media_type');
  }
  const bytes = await readLimited(request, 65_536);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw invalid();
  }
}
async function principal(store, request, write) {
  const raw = cookieToken(request.headers);
  if (!raw) throw unauthorized();
  const session = store.session(await tokenHash(raw));
  const csrf = await csrfFor(raw);
  if (write && !equal(csrf, request.headers.get('x-csrf-token'))) throw forbidden();
  store.session(session.token_hash);
  return { session, csrf };
}
async function binding(store, request, purpose) {
  if (purpose === 'link') return (await principal(store, request, true)).session.token_hash;
  if (purpose !== 'login') throw invalid();
  return null;
}

async function providerStart(store, env, fetcher, request, provider, payload, ip) {
  const body = object(payload, provider === 'email'
    ? ['purpose', 'browserProof', 'email', 'locale'] : ['purpose', 'browserProof'], ['purpose', 'browserProof']);
  const proofHash = await hash(valueOfToken(body.browserProof));
  const sessionHash = await binding(store, request, body.purpose);
  const id = randomToken();
  const flow = { id, proofHash, sessionHash, provider, purpose: body.purpose, ip };
  if (provider === 'email') {
    const email = emailAddress(body.email);
    const code = otpCode();
    flow.addressLimit = await keyedHash(env.SPYDER_RATE_SECRET, 'address-limit', email.toLowerCase());
    flow.data = {
      subject: await keyedHash(env.SPYDER_EMAIL_SUBJECT_SECRET, 'email-subject', email),
      digest: await keyedHash(env.SPYDER_OTP_SECRET, 'delivery-code', id, code)
    };
    store.reserveFlow(flow);
    try {
      await sendCode(env, fetcher, { email, code, locale: body.locale, flowId: id });
    } catch (error) {
      store.revokeFlow(id);
      throw error;
    }
    store.supersedeCodes(flow);
    return response({ flowId: id, expiresIn: 300 });
  }
  const nonce = randomToken();
  const verifier = randomToken();
  flow.data = { nonce, verifier };
  const url = await authorizationUrl(env, provider, id, nonce, verifier);
  store.reserveFlow(flow);
  return response({ flowId: id, authorizationUrl: url, expiresIn: 300 });
}

async function providerFinish(store, env, fetcher, request, provider, payload, ip) {
  const body = object(payload, ['purpose', 'flowId', 'browserProof', 'code']);
  const id = valueOfToken(body.flowId);
  const proofHash = await hash(valueOfToken(body.browserProof));
  const sessionHash = await binding(store, request, body.purpose);
  const { code } = body;
  if (typeof code !== 'string' || (provider === 'email' ? !/^\d{6}$/.test(code) : !/^[\x21-\x7e]{1,4096}$/.test(code))) throw invalid();
  const digest = provider === 'email' ? await keyedHash(env.SPYDER_OTP_SECRET, 'delivery-code', id, code) : null;
  const flow = store.consumeProof({ id, provider, purpose: body.purpose, proofHash, sessionHash, digest, ip });
  if (!flow) throw unauthorized();
  const subject = provider === 'email' ? flow.subject : await exchange(env, fetcher, provider, code, flow);
  const session = await newSession();
  const result = store.settle({ provider, subject, sessionHash, proofHash, newSession: session });
  return result.id ? sessionResponse(result, session) : response(result);
}

async function api(store, env, fetcher, request) {
  const url = new URL(request.url);
  if (url.origin !== ORIGIN) throw forbidden();
  const path = url.pathname;
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const read = method === 'GET';
  if (!read && request.headers.get('origin') !== ORIGIN) throw forbidden();

  if (read && path === '/health/ready') {
    store.row('SELECT 1');
    if (!tokenPattern.test(env.SPYDER_RATE_SECRET || '') || !providers.some(provider => configured(env, provider))) throw unavailable();
    return response({ status: 'ok' });
  }
  if (read && path === '/v1/public/identity/capabilities') {
    return response({ protocol: 'spyder-universal-identity-v1', origin: ORIGIN, rpId: url.hostname,
      passkey: false, native: false, chain: 'not_connected', legacyMigration: false, commercial: true,
      google: configured(env, 'google'), apple: configured(env, 'apple'), email: configured(env, 'email') });
  }
  if (read && path.startsWith('/v1/public/identity/name/')) {
    const handle = path.slice(path.lastIndexOf('/') + 1);
    if (!isHandle(handle)) throw invalid();
    return response({ availableLocally: !store.row('SELECT 1 FROM accounts WHERE handle=?', handle), chainConfirmed: false });
  }
  if (read && path.startsWith('/v1/public/signatures/')) return publicSignature(store, path);
  if (read && path.startsWith('/v1/public/')) return publicSpace(store, url);

  const providerRoute = credentialsRoute.exec(path);
  if (method === 'POST' && (providerRoute || path === '/v1/identity/provider/create')) {
    const ip = request.headers.get('x-spyder-edge-ip');
    if (!ip || !/^[0-9a-f:.]{3,45}$/i.test(ip)) throw forbidden();
    if (!tokenPattern.test(env.SPYDER_RATE_SECRET || '')) throw unavailable();
    const key = await keyedHash(env.SPYDER_RATE_SECRET, 'client-ip', ip);
    if (providerRoute) {
      const [, provider, action] = providerRoute;
      if (!providers.includes(provider) || !configured(env, provider)) throw unavailable();
      const payload = await jsonBody(request);
      return action === 'start'
        ? providerStart(store, env, fetcher, request, provider, payload, key)
        : providerFinish(store, env, fetcher, request, provider, payload, key);
    }
    const payload = object(await jsonBody(request), ['ticket', 'browserProof', 'handle', 'title']);
    if (typeof payload.handle !== 'string' || !isHandle(payload.handle) || typeof payload.title !== 'string' || !payload.title.trim() ||
        Array.from(payload.title).length > 120 || /[\x00-\x1f\x7f-\x9f]/.test(payload.title)) throw invalid();
    const ticket = valueOfToken(payload.ticket);
    const proofHash = await hash(valueOfToken(payload.browserProof));
    const session = await newSession();
    store.budget('create:ip:' + key, 20, 3600, now());
    const account = store.create({ ticket, proofHash, handle: payload.handle, title: payload.title.trim(), newSession: session });
    return sessionResponse(account, session);
  }

  const { session, csrf } = await principal(store, request, !read);
  if (read) {
    if (path === '/v1/session') return response({ userId: session.account_id, handle: session.handle, csrfToken: csrf });
    if (path === '/v1/identity/profile') return response(store.profile(session));
    if (path === '/v1/identity/security') return response(store.security(session));
  }
  if (method === 'POST' && path === '/v1/identity/session/refresh') {
    const replacement = await newSession();
    store.rotate(session, replacement);
    return sessionResponse({ id: session.account_id, handle: session.handle }, replacement, session.expires_at - now());
  }
  if (method === 'POST' && ['/v1/auth/logout', '/v1/auth/logout-all'].includes(path)) {
    store.revoke(session, path.slice(path.lastIndexOf('/') + 1));
    return empty(cookie('', 0));
  }
  if (method === 'POST' && path === '/v1/identity/account/delete') {
    const { handle } = object(await jsonBody(request), ['handle']);
    store.revoke(session, 'delete', handle);
    return empty(cookie('', 0));
  }
  const lastPart = path.slice(path.lastIndexOf('/') + 1);
  if (method === 'DELETE' && path.startsWith('/v1/identity/sessions/') && ident.test(lastPart)) {
    store.revoke(session, 'session', lastPart);
    return empty();
  }
  if (method === 'DELETE' && path.startsWith('/v1/identity/methods/') && providers.includes(lastPart)) {
    store.revoke(session, 'method', lastPart);
    return empty();
  }
  const context = { method, path, jsonBody, object, response, empty, images: env.ID_IMAGES };
  if (path.startsWith('/v1/signatures') || path.startsWith('/v1/signature/requests')) {
    return signatureApi(store, request, session, context);
  }
  return workspace(store, request, session, context);
}

export function createAuthApi(store, env, fetcher = globalThis.fetch.bind(globalThis)) {
  return async request => {
    try {
      return await api(store, env, fetcher, request);
    } catch (error) {
      // Do not emit request headers, addresses, token material or provider response bodies.
      const expected = error instanceof AuthError;
      const status = expected ? error.status : 503;
      return response({ code: expected ? error.message : 'service_unavailable' }, status,
        status === 429 ? { 'retry-after': '60' } : undefined);
    }
  };
}
