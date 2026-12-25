const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const ORIGIN = 'https://id.spyder.ac';
export const CALLBACK = ORIGIN + '/auth/callback';
export const tokenPattern = /^[0-9a-f]{64}$/;
export const now = () => Math.floor(Date.now() / 1000);
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));

export class AuthError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

export const invalid = () => new AuthError(422, 'invalid');
export const unauthorized = () => new AuthError(401, 'unauthorized');
export const forbidden = () => new AuthError(403, 'forbidden');
export const unavailable = () => new AuthError(503, 'provider_unavailable');

export function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

export const hash = async data => hex(await crypto.subtle.digest('SHA-256', encoder.encode(data)));
export async function keyedHash(secret, ...parts) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(parts))));
}

export function emailAddress(value) {
  if (typeof value !== 'string') throw invalid();
  const email = value.trim();
  const [local, domain, extra] = email.split('@');
  if (extra !== undefined || email.length > 254 || !/^[A-Za-z0-9_+.-]{1,64}$/.test(local) ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..') || !domain?.includes('.') ||
      !domain.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) throw invalid();
  // Preserve the exact local part as in the Axum contract. Apply case folding only to delivery limits.
  return local + '@' + domain.toLowerCase();
}

export function otpCode() {
  const sample = new Uint32Array(1);
  do crypto.getRandomValues(sample);
  while (sample[0] >= 4_294_000_000);
  return String(sample[0] % 1_000_000).padStart(6, '0');
}

const oidc = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    keys: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    pkce: true
  },
  apple: {
    authorize: 'https://appleid.apple.com/auth/authorize',
    token: 'https://appleid.apple.com/auth/token',
    keys: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
    pkce: false
  }
};

export const providers = ['google', 'apple', 'email'];
export function configured(env, provider) {
  if (!providers.includes(provider) || env['ID_' + provider.toUpperCase() + '_ENABLED'] !== '1') return false;
  if (provider === 'google') return !!(env.SPYDER_GOOGLE_CLIENT_ID && env.SPYDER_GOOGLE_CLIENT_SECRET);
  if (provider === 'apple') return !!(env.SPYDER_APPLE_CLIENT_ID && env.SPYDER_APPLE_TEAM_ID &&
    env.SPYDER_APPLE_KEY_ID && env.SPYDER_APPLE_PRIVATE_KEY);
  return !!(env.SPYDER_EMAIL_API_KEY && env.SPYDER_EMAIL_FROM &&
    tokenPattern.test(env.SPYDER_OTP_SECRET || '') && tokenPattern.test(env.SPYDER_EMAIL_SUBJECT_SECRET || ''));
}

function base64url(data) {
  return btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function decodeBase64(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) throw unauthorized();
  return Uint8Array.from(atob(segment.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
}

export async function authorizationUrl(env, provider, state, nonce, verifier) {
  const config = oidc[provider];
  const url = new URL(config.authorize);
  url.search = new URLSearchParams({
    client_id: provider === 'google' ? env.SPYDER_GOOGLE_CLIENT_ID : env.SPYDER_APPLE_CLIENT_ID,
    response_type: 'code', redirect_uri: CALLBACK, state, nonce, response_mode: 'query'
  });
  // Apple uses query callbacks for code-only requests with no name or email scopes.
  if (config.pkce) {
    url.searchParams.set('scope', 'openid');
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('code_challenge', base64url(await crypto.subtle.digest('SHA-256', encoder.encode(verifier))));
    url.searchParams.set('prompt', 'select_account');
  }
  return url.href;
}

async function appleSecret(env, timestamp) {
  const body = env.SPYDER_APPLE_PRIVATE_KEY.trim()
    .replace(/^-----BEGIN PRIVATE KEY-----/, '').replace(/-----END PRIVATE KEY-----$/, '').replace(/\s+/g, '');
  const privateKey = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(body), c => c.charCodeAt(0)),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = { alg: 'ES256', kid: env.SPYDER_APPLE_KEY_ID };
  const claims = { iss: env.SPYDER_APPLE_TEAM_ID, sub: env.SPYDER_APPLE_CLIENT_ID, aud: oidc.apple.issuers[0],
    iat: timestamp, exp: timestamp + 300 };
  const encodeJson = value => base64url(encoder.encode(JSON.stringify(value)));
  const message = encodeJson(header) + '.' + encodeJson(claims);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoder.encode(message));
  return message + '.' + base64url(signature);
}

export async function verifyIdToken(token, keys, { provider, client, nonce, timestamp = now() }) {
  try {
    if (typeof token !== 'string' || token.length > 16_384) throw unauthorized();
    const pieces = token.split('.');
    if (pieces.length !== 3) throw unauthorized();
    const [header, payload, signature] = pieces;
    const parse = text => JSON.parse(decoder.decode(decodeBase64(text)));
    const { alg, kid, crit } = parse(header);
    if (alg !== 'RS256' || typeof kid !== 'string' || !kid || crit !== undefined || !Array.isArray(keys)) throw unauthorized();
    const matching = keys.filter(key => key.kid === kid && key.kty === 'RSA' && (!key.alg || key.alg === alg) &&
      (!key.use || key.use === 'sig'));
    if (matching.length !== 1) throw unauthorized();
    const key = await crypto.subtle.importKey('jwk', matching[0], { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (key.algorithm.modulusLength < 2048 ||
        !await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decodeBase64(signature), encoder.encode(header + '.' + payload))) {
      throw unauthorized();
    }
    const claims = parse(payload);
    const audience = claims.aud === client || (Array.isArray(claims.aud) && claims.aud.length === 1 && claims.aud[0] === client);
    if (!oidc[provider].issuers.includes(claims.iss) || !audience || (claims.azp !== undefined && claims.azp !== client) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= timestamp ||
        !Number.isSafeInteger(claims.iat) || claims.iat > timestamp + 30 || timestamp - claims.iat > 600 ||
        (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > timestamp)) ||
        !equal(claims.nonce, nonce) || typeof claims.sub !== 'string' || !/^[^\x00-\x20\x7f-\x9f]{1,255}$/.test(claims.sub)) {
      throw unauthorized();
    }
    return claims.sub;
  } catch {
    throw unauthorized();
  }
}

async function providerFetch(fetcher, url, init) {
  try {
    const response = await fetcher(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw unavailable();
    }
    return response;
  } catch {
    throw unavailable();
  }
}

export async function readLimited(request, limit) {
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) throw new AuthError(413, 'too_large');
  const chunks = [];
  let size = 0;
  const reader = request.body?.getReader();
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw new AuthError(413, 'too_large');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
async function remoteJson(response) {
  try {
    return JSON.parse(decoder.decode(await readLimited(response, 131_072)));
  } catch {
    throw unavailable();
  }
}

export async function exchange(env, fetcher, provider, code, flow) {
  const config = oidc[provider];
  const client = provider === 'google' ? env.SPYDER_GOOGLE_CLIENT_ID : env.SPYDER_APPLE_CLIENT_ID;
  let secret;
  try {
    secret = provider === 'google' ? env.SPYDER_GOOGLE_CLIENT_SECRET : await appleSecret(env, now());
  } catch {
    throw unavailable();
  }
  const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: client,
    client_secret: secret, code, redirect_uri: CALLBACK });
  if (config.pkce) body.set('code_verifier', flow.verifier);
  const token = await providerFetch(fetcher, config.token, { method: 'POST', body });
  if (!token.ok) {
    await token.body?.cancel();
    throw token.status < 500 ? unauthorized() : unavailable();
  }
  const { id_token: raw } = await remoteJson(token);
  const response = await providerFetch(fetcher, config.keys, {});
  if (!response.ok) {
    await response.body?.cancel();
    throw unavailable();
  }
  const { keys } = await remoteJson(response);
  return verifyIdToken(raw, keys, { provider, client, nonce: flow.nonce });
}

const mail = {
  en: ['Your Spyder ID verification code', 'Enter this code to continue with Spyder ID.', 'The code expires in 5 minutes. If you did not request it, ignore this email.'],
  ru: ['Код подтверждения Spyder ID', 'Введите этот код, чтобы продолжить вход в Spyder ID.', 'Код действует 5 минут. Если вы его не запрашивали, проигнорируйте письмо.'],
  uz: ['Spyder ID tasdiqlash kodi', 'Spyder ID orqali davom etish uchun kodni kiriting.', 'Kod 5 daqiqa amal qiladi. Kodni so‘ramagan bo‘lsangiz, xatga e’tibor bermang.']
};
export async function sendCode(env, fetcher, { email, code, locale, flowId }) {
  const [subject, intro, expiry] = Object.hasOwn(mail, locale) ? mail[locale] : mail.en;
  const result = await providerFetch(fetcher, 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.SPYDER_EMAIL_API_KEY, 'content-type': 'application/json',
      'idempotency-key': 'spyder-id-otp-' + flowId },
    body: JSON.stringify({ from: env.SPYDER_EMAIL_FROM, to: [email], subject,
      text: [intro, code, expiry].join('\n\n'),
      html: `<div style="background:#fff;color:#111;padding:32px;font-family:system-ui"><strong>Spyder ID</strong><p>${intro}</p><p style="font-size:32px;letter-spacing:0.2em;color:#c51930"><strong>${code}</strong></p><p>${expiry}</p></div>` })
  });
  await result.body?.cancel();
  if (!result.ok) throw unavailable();
}
