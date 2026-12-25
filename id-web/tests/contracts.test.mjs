import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { test } from 'node:test';
import { createPreview } from '../scripts/preview.mjs';

async function startPreview(t) {
  const server = createPreview().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { port } = server.address();
  // Raw request paths preserve duplicate separators and dot segments.
  return (path, method = 'GET', host = 'localhost:' + port) => new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, method, path, headers: { host }, agent: false
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function checkIsolation(headers) {
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  const policy = headers['content-security-policy'].split(/;\s*/);
  for (const directive of ["default-src 'none'", "script-src 'self'", "style-src 'self'",
    "img-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'"]) {
    assert.ok(policy.includes(directive), directive);
  }
  assert.equal(headers['set-cookie'], undefined);
}

test('preview serves local assets with matching GET and HEAD metadata', async t => {
  const send = await startPreview(t);
  for (const [name, mime] of [
    ['index.html', 'text/html'], ['app.mjs', 'text/javascript'], ['app.css', 'text/css'],
    ['design.css', 'text/css'], ['ui/design.mjs', 'text/javascript'], ['core/routes.mjs', 'text/javascript'], ['assets/SpyderSignature-v1.svg', 'image/svg+xml'],
    ['assets/favicon-48.png', 'image/png'], ['assets/founder.webp', 'image/webp']
  ]) {
    const file = await readFile(new URL('../src/' + name, import.meta.url));
    const path = '/' + name;
    const get = await send(path + '?preview=1');
    const head = await send(path, 'HEAD');
    for (const res of [get, head]) {
      assert.equal(res.status, 200, path);
      checkIsolation(res.headers);
      assert.equal(res.headers['content-type'].split(';')[0], mime);
      assert.equal(Number(res.headers['content-length']), file.length);
    }
    assert.deepEqual(get.body, file);
    assert.equal(head.body.length, 0);
    if (name === 'index.html') assert.deepEqual((await send('/')).body, file);
  }
});

test('preview rejects unknown hosts, writes and files outside its allowlist', async t => {
  const send = await startPreview(t);
  for (const path of ['/unknown', '/v1/session', '/site/index.html', '/scripts/preview.mjs',
    '/../docs/spyder-id/openapi.json', '/%2e%2e/index.html', '//index.html']) {
    const res = await send(path);
    assert.equal(res.status, 404, path);
    checkIsolation(res.headers);
  }
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
    const res = await send('/index.html', method);
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, 'GET, HEAD');
    checkIsolation(res.headers);
  }
  const foreign = await send('/', 'GET', 'id.spyder.ac');
  assert.equal(foreign.status, 421);
  checkIsolation(foreign.headers);
});

const spec = JSON.parse(await readFile(new URL('../../docs/spyder-id/openapi.json', import.meta.url), 'utf8'));

function resolve(value) {
  if (!value?.$ref) return value;
  assert.match(value.$ref, /^#\/components\//);
  const target = value.$ref.slice(2).split('/').reduce((item, part) => item?.[part], spec);
  assert.ok(target, value.$ref);
  return target;
}

test('OpenAPI uses local references, illustrative origin, unique operations and explicit path parameters', () => {
  assert.equal(spec.openapi, '3.1.0');
  assert.deepEqual(spec.servers.map(server => server.url), ['https://id.example.invalid']);
  function checkReferences(node) {
    if (!node || typeof node !== 'object') return;
    resolve(node);
    Object.values(node).forEach(checkReferences);
  }
  checkReferences(spec);
  const operations = new Set();
  for (const [path, item] of Object.entries(spec.paths)) {
    assert.ok(path.startsWith('/v1/'));
    const expected = [...path.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
    for (const [method, operation] of Object.entries(item)) {
      if (method === 'parameters') continue;
      assert.ok(operation.operationId && !operations.has(operation.operationId));
      operations.add(operation.operationId);
      const params = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map(resolve);
      const names = params.filter(p => p.in === 'path' && p.required).map(p => p.name);
      assert.deepEqual(names.sort(), expected, method + ' ' + path);
      assert.ok(operation.responses['200']);
      for (const response of Object.values(operation.responses).map(resolve)) {
        assert.equal(resolve(response.headers['Cache-Control']).schema.const, 'no-store');
      }
    }
  }
  assert.equal(operations.size, 6);
});

test('OpenAPI isolates visitor data and requires session, CSRF and version checks for changes', () => {
  const { paths, components } = spec;
  assert.equal(components.securitySchemes.session.in, 'cookie');
  assert.deepEqual(spec.security, [{ session: [] }]);
  const visitor = paths['/v1/public/{handle}'].get;
  assert.deepEqual(visitor.security, []);
  const snapshot = resolve(visitor.responses['200'].content['application/json'].schema);
  assert.equal(snapshot.additionalProperties, false);
  assert.deepEqual(Object.keys(snapshot.properties).sort(), ['content', 'handle', 'space']);
  const content = resolve(snapshot.properties.content);
  assert.equal(content.additionalProperties, false);
  assert.deepEqual(Object.keys(content.properties).sort(), ['bio', 'template', 'title']);

  const draft = paths['/v1/spaces/{spaceId}/draft'];
  const publish = paths['/v1/spaces/{spaceId}/publish'].post;
  for (const op of [paths['/v1/session'].get, paths['/v1/spaces'].get, draft.get, draft.put, publish]) {
    assert.deepEqual(op.security ?? spec.security, [{ session: [] }]);
    assert.ok(op.responses['401']);
  }
  const header = (op, name) => op.parameters.map(resolve)
    .find(p => p.in === 'header' && p.required && p.name === name);
  for (const op of [draft.put, publish]) assert.ok(header(op, 'X-CSRF-Token'));
  const tag = resolve(draft.get.responses['200']).headers.ETag;
  assert.equal(tag.required, true);
  assert.deepEqual(header(draft.put, 'If-Match').schema, tag.schema);
  assert.ok(draft.put.responses['412'] && draft.put.responses['428']);
  assert.ok(publish.requestBody.required && publish.responses['409']);
  assert.ok(publish.requestBody.content['application/json'].schema.required.includes('expectedVersion'));
});
