import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routes, reservedHandles, resolveRoute } from '../src/core/routes.mjs';

const origin = 'https://id.spyder.ac';

test('the immutable catalogue maps all 27 page types and their planned releases', () => {
  assert.equal(new Set(routes.map(route => route.key)).size, 27);
  assert.ok(Object.isFrozen(routes));
  assert.ok(routes.every(Object.isFrozen));
  const samples = [
    '/', '/templates', '/pricing', '/sign-in', '/start', '/app', '/app/spaces',
    '/app/spaces/Az_09-1/edit', '/app/cards', '/app/print', '/app/share',
    '/app/business', '/app/business/xyz/people', '/app/settings', '/@aziz',
    '/support', '/privacy', '/terms', '/404', '/store', '/store/products/black-metal',
    '/store/checkout', '/app/orders', '/app/signature', '/app/signature/documents/42',
    '/app/signature/requests', '/verify/receipt-42'
  ];
  assert.equal(routes.length, samples.length);
  samples.forEach((path, i) => {
    const route = resolveRoute(origin + path);
    const id = String(i + 1).padStart(2, '0');
    assert.equal(route?.id, id, path);
    assert.equal(routes[i].id, id);
    assert.equal(route.release, i < 19 ? 'R1' : i < 23 ? 'R2' : 'R4');
    const session = path.startsWith('/app') || path === '/start' || path === '/store/checkout';
    assert.equal(route.access, session ? 'session' : ['15', '27'].includes(id) ? 'scoped' : 'public');
  });
});

test('profile aliases preserve the target and require published data', () => {
  for (const suffix of ['', '/', '/business', '/social/', '/portfolio', '/week-2']) {
    const route = resolveRoute('https://Aziz.spyder.ac' + suffix);
    assert.equal(route?.id, '15');
    assert.equal(route.host, '*.spyder.ac');
    assert.equal(route.access, 'scoped');
    assert.deepEqual(route.params, {
      handle: 'aziz',
      ...(suffix.length > 1 ? { spaceSlug: suffix.split('/')[1] } : {})
    });
    assert.deepEqual(resolveRoute(origin + '/@aziz' + suffix), route);
  }
  assert.deepEqual(resolveRoute('https://umar.spyder.ac/').params, { handle: 'umar' });
});

test('query, fragment and one trailing slash never affect routing or supply parameters', () => {
  assert.deepEqual(resolveRoute('HTTPS://ID.SPYDER.AC:443'), resolveRoute(origin + '/'));
  for (const [path, params] of [
    ['/app/spaces/az-92_M/edit', { spaceId: 'az-92_M' }],
    ['/app/business/UM-01/people', { orgId: 'UM-01' }],
    ['/app/signature/documents/ABc-9', { documentId: 'ABc-9' }],
    ['/store/products/metal-2', { slug: 'metal-2' }],
    ['/verify/rc_1', { receiptId: 'rc_1' }]
  ]) {
    const a = resolveRoute(origin + path);
    assert.deepEqual(a.params, params);
    assert.deepEqual(resolveRoute(origin + path + '/?spaceId=other&x=%23#demo'), a);
  }
});

test('reserved names cannot be claimed through either profile syntax', () => {
  for (const handle of reservedHandles) {
    if (handle !== 'id') assert.equal(resolveRoute('https://' + handle + '.spyder.ac/'), null);
    assert.equal(resolveRoute(origin + '/@' + handle), null);
  }
  for (const handle of ['-name', 'name-', 'two.labels', 'xn--profile', 'i_d', 'x'.repeat(64)]) {
    assert.equal(resolveRoute('https://' + handle + '.spyder.ac'), null);
    assert.equal(resolveRoute(origin + '/@' + handle), null);
  }
});

test('host boundaries keep Network, CEO, local previews and external targets separate', () => {
  for (const bad of [
    undefined, null, {}, '', '/', 'https://spyder.ac/', 'https://ceo.spyder.ac/projects/spyder',
    'http://localhost:8080/app', 'https://localhost', 'https://127.0.0.1/',
    'https://id.spyder.ac.attacker.test/', 'https://ceo.id.spyder.ac/',
    'https://a@id.spyder.ac/', 'https://id.spyder.ac@aziz.spyder.ac/',
    'http://id.spyder.ac/', 'https://id.spyder.ac:8443/', 'https://id.spyder.ac./',
    'https://%69d.spyder.ac/', 'https://іd.spyder.ac/', 'https://id.spyder.ac\n/',
    'https://user.spyder.ac/app', 'https://user.spyder.ac/api', 'https://user.spyder.ac/a/b'
  ]) assert.equal(resolveRoute(bad), null, String(bad));
});

test('unknown and ambiguous paths cannot fall through to a valid page', () => {
  for (const bad of [
    '//', '/app//spaces', '/app//', '/app/../app', '/app/%2e%2e/app',
    '/app/spaces/%2F/edit', '/app/spaces/./edit', '/app/spaces/%252f/edit',
    '/app\\spaces', '/app/spaces/abc/edit/extra', '/app/unknown', '/verify',
    '/unknown', '/api', '/@', '/@aziz/@someone', '/@aziz/admin', '/@aziz/hidden/nested',
    '/verify/' + 'x'.repeat(129), '/app/spaces/:spaceId/edit', '/store/products/a_b'
  ]) assert.equal(resolveRoute(origin + bad), null, bad);
});
