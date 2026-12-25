// Design Master Plan 1.0. Matching only identifies a page type. A server must
// independently check release availability, session, ownership and visibility.
// No preview host, request handler, redirects or network operations live here.
const ID_HOST = 'id.spyder.ac';
const PUBLIC_HOST = '*.spyder.ac';

export const reservedHandles = Object.freeze([
  'id', 'ceo', 'www', 'api', 'app', 'root', 'network', 'wallet', 'admin',
  'accounts', 'auth', 'login', 'verify', 'signature', 'cdn', 'assets', 'static',
  'media', 'mail', 'support', 'help', 'docs', 'developers', 'store', 'status',
  'go', 'link', 'card', 'cards', 'spaces', 'pass', 'messenger', 'rpc', 'chain',
  'devnet', 'mainnet', 'explorer', 'dev', 'test', 'staging', 'preview', 'spyder'
]);

// Access labels describe requirements for future handlers.
// session: require an authenticated account and resource-level authorization.
// scoped: check this publication/receipt before returning even its metadata.
function page(id, key, path, access, release, host = ID_HOST) {
  return Object.freeze({ id, key, host, path, access, release });
}

export const routes = Object.freeze([
  page('01', 'home',       '/',                                   'public',  'R1'),
  page('02', 'templates',  '/templates',                          'public',  'R1'),
  page('03', 'pricing',    '/pricing',                            'public',  'R1'),
  page('04', 'signIn',     '/sign-in',                            'public',  'R1'),
  page('05', 'onboarding', '/start',                              'session', 'R1'),
  page('06', 'dashboard',  '/app',                                'session', 'R1'),
  page('07', 'spaces',     '/app/spaces',                         'session', 'R1'),
  page('08', 'studio',     '/app/spaces/:spaceId/edit',           'session', 'R1'),
  page('09', 'cards',      '/app/cards',                          'session', 'R1'),
  page('10', 'print',      '/app/print',                          'session', 'R1'),
  page('11', 'share',      '/app/share',                          'session', 'R1'),
  page('12', 'business',   '/app/business',                       'session', 'R1'),
  page('13', 'people',     '/app/business/:orgId/people',         'session', 'R1'),
  page('14', 'settings',   '/app/settings',                       'session', 'R1'),
  page('15', 'profile',    '/:spaceSlug?',                        'scoped',  'R1', PUBLIC_HOST),
  page('16', 'support',    '/support',                            'public',  'R1'),
  page('17', 'privacy',    '/privacy',                            'public',  'R1'),
  page('18', 'terms',      '/terms',                              'public',  'R1'),
  page('19', 'unavailable','/404',                                'public',  'R1'),
  page('20', 'store',      '/store',                              'public',  'R2'),
  page('21', 'product',    '/store/products/:slug',               'public',  'R2'),
  page('22', 'checkout',   '/store/checkout',                     'session', 'R2'),
  page('23', 'orders',     '/app/orders',                         'session', 'R2'),
  page('24', 'signature',  '/app/signature',                      'session', 'R4'),
  page('25', 'document',   '/app/signature/documents/:documentId','session', 'R4'),
  page('26', 'requests',   '/app/signature/requests',             'session', 'R4'),
  page('27', 'verify',     '/verify/:receiptId',                  'scoped',  'R4')
]);

const profile = routes.find(route => route.key === 'profile');
const platform = routes.filter(route => route.host === ID_HOST).map(route => ({
  route, parts: segments(route.path)
}));
const reserved = new Set(reservedHandles);
const internalPaths = new Set(['api', 'app', 'v1', 'oauth', 'admin', 'internal', 'assets']);
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const identifier = /^[A-Za-z0-9_-]{1,128}$/;

function segments(path) {
  return path === '/' ? [] : path.slice(1).split('/');
}

function matchProfile(handle, parts) {
  if (!label.test(handle) || handle.startsWith('xn--') || reserved.has(handle)) return null;
  const [spaceSlug] = parts;
  if (parts.length > 1 || (spaceSlug && (!label.test(spaceSlug) || internalPaths.has(spaceSlug)))) {
    return null;
  }
  return { ...profile, params: spaceSlug ? { handle, spaceSlug } : { handle } };
}

function matchPlatform(parts) {
  for (const { route, parts: pattern } of platform) {
    if (parts.length !== pattern.length) continue;
    const params = {};
    const matched = pattern.every((part, index) => {
      const value = parts[index];
      if (!part.startsWith(':')) return part === value;
      const name = part.slice(1);
      if (!(name === 'slug' ? label : identifier).test(value)) return false;
      params[name] = value;
      return true;
    });
    if (matched) return { ...route, params };
  }
  return null;
}

/**
 * Resolve canonical HTTPS links and the /@handle fallback. ASCII-only routing
 * keeps the incoming host and path unambiguous before URL normalization.
 * Query and fragment values are intentionally excluded from the result.
 * @param {string} url Absolute target URL, not the local preview's origin.
 * @returns {object|null} Page descriptor with params, or null for an unknown target.
 */
export function resolveRoute(url) {
  if (typeof url !== 'string' || /[\x00-\x20\x7f\\]/.test(url)) return null;
  const target = url.split(/[?#]/, 1)[0];
  const match = /^https:\/\/([a-zA-Z0-9-]+)\.spyder\.ac(?::443)?(\/[a-zA-Z0-9_@/-]*)?$/i.exec(target);
  if (!match) return null;
  const hostLabel = match[1].toLowerCase();
  const path = match[2] || '/';
  if (path.includes('//')) return null;
  const parts = segments(path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path);
  if (hostLabel !== 'id') return matchProfile(hostLabel, parts);
  if (parts[0]?.startsWith('@')) return matchProfile(parts[0].slice(1), parts.slice(1));
  return matchPlatform(parts);
}
