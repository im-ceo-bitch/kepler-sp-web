import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { designOptions, templates } from '../src/core/preview.mjs';
import { reservedHandles } from '../src/core/routes.mjs';

const read = file => readFile(new URL('../../' + file, import.meta.url), 'utf8');
const spec = JSON.parse(await read('docs/spyder-id/07-openapi.json'));
const { schemas } = spec.components;

function resolve(value) {
  if (!value?.$ref) return value;
  assert.match(value.$ref, /^#\/components\/(headers|parameters|responses|schemas)\/\w+$/);
  const target = value.$ref.slice(2).split('/').reduce((node, name) => node?.[name], spec);
  assert.ok(target, value.$ref);
  return target;
}

function checkRefs(node) {
  if (!node || typeof node !== 'object') return;
  resolve(node);
  if (node.pattern) assert.doesNotThrow(() => new RegExp(node.pattern, 'u'));
  Object.values(node).forEach(checkRefs);
}

function operations() {
  return Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.entries(item).filter(([key]) => key !== 'parameters')
      .map(([method, op]) => ({path, method, op, item})));
}

test('07 contract covers the complete Rust v1 route set with locally resolved references', async () => {
  assert.equal(spec.openapi, '3.1.0');
  assert.deepEqual(spec.servers.map(s => s.url), ['http://127.0.0.1:4174']);
  checkRefs(spec);
  const rust = (await Promise.all(['http.rs','accounts.rs'].map(name =>
    read('id-backend/src/' + name)))).join('\n');
  const actual = [...rust.matchAll(/\.route\(\s*"(\/v1\/[^"]+)"/g)].map(m => m[1]).sort();
  const listed = Object.keys(spec.paths).map(path => path.replace(/\{(?:spaceId|mediaId)\}/, '{id}')).sort();
  assert.deepEqual(listed,actual);
  const ops = operations();
  assert.equal(ops.length, 38);
  const identifiers = new Set();
  for (const {path, item, op} of ops) {
    assert.ok(op.operationId && !identifiers.has(op.operationId), path);
    identifiers.add(op.operationId);
    const pathParams = [...(item.parameters || []), ...(op.parameters || [])].map(resolve)
      .filter(p => p.in === 'path' && p.required).map(p => p.name);
    assert.deepEqual(pathParams.sort(), [...path.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort());
    assert.ok(op.responses.default && op.responses['429']);
    for (const [status, value] of Object.entries(op.responses)) {
      const response = resolve(value);
      assert.equal(resolve(response.headers['Cache-Control']).schema.const, 'no-store');
      if (status === '204') assert.equal(response.content, undefined);
      else assert.ok(response.content);
      if (status === 'default' || Number(status) >= 400) {
        assert.equal(resolve(response.content['application/json'].schema), schemas.Error);
      }
    }
  }
});

test('07 contract separates public reads, credential issuance and protected writes', () => {
  assert.equal(spec.components.securitySchemes.session.in, 'cookie');
  assert.deepEqual(spec.security, [{session:[]}]);
  const starts = new Set(['register','login','recover']);
  for (const {method, path, op} of operations()) {
    const anon = path.startsWith('/v1/public/') || starts.has(op.operationId);
    assert.deepEqual(op.security ?? spec.security, anon ? [] : [{session:[]}], path);
    if (!anon) assert.ok(op.responses['401']);
    const headers = (op.parameters || []).map(resolve).filter(p => p.in === 'header' && p.required);
    const has = name => headers.some(p => p.name === name);
    assert.equal(has('Origin'), method !== 'get');
    assert.equal(has('X-CSRF-Token'), method !== 'get' && !anon);
    assert.equal(has('If-Match'), op.operationId === 'saveDraft');
    if (method !== 'get') assert.ok(op.responses['403']);
    if (method === 'delete') assert.ok(!op.requestBody && op.responses['204']);
    if (method === 'put' || method === 'post') assert.equal(op.requestBody.required, true);
    if (path.startsWith('/v1/auth/')) {
      const success = op.responses['204'] ?? op.responses['200'];
      assert.equal(resolve(success.headers['Set-Cookie']).required, true);
    }
    if (['publishSpace','unpublishSpace','archiveSpace','restoreSpace'].includes(op.operationId)) {
      assert.ok(op.responses['409']);
      assert.equal(resolve(op.requestBody.content['application/json'].schema), schemas.VersionInput);
    }
  }
  const draft = spec.paths['/v1/spaces/{spaceId}/draft'];
  assert.ok(draft.put.responses['412'] && draft.put.responses['428']);
  for (const op of [draft.put, draft.get]) {
    assert.equal(resolve(resolve(op.responses['200'].headers.ETag).schema), schemas.DraftTag);
  }
  assert.deepEqual(schemas.Session.required.sort(), ['csrfToken','handle','userId']);
  assert.deepEqual(schemas.KeyIssue.required.sort(), ['accessKey','csrfToken','handle','recoveryKey','userId']);
});

test('07 contract fixes public field allowlists, Studio tokens and handle reservations', () => {
  for (const [key, allowed] of Object.entries({
    PublicSpace:['handle','space','content'],
    PublicLink:['title','slug','isDefault'],
    Content:['title','template','bio','design','kind','role','phone','email','studio'],
    Design:Object.keys(designOptions),
    Member:['handle','permissions'],
    GrantInput:['edit','publish']
  })) {
    assert.equal(schemas[key].additionalProperties, false);
    assert.deepEqual(Object.keys(schemas[key].properties).sort(), allowed.sort());
  }
  assert.deepEqual(schemas.Handle.not.enum, reservedHandles);
  assert.deepEqual(schemas.Content.properties.template.enum, templates);
  for (const [key, values] of Object.entries(designOptions)) {
    assert.deepEqual(schemas.Design.properties[key].enum, values);
  }
  assert.deepEqual(schemas.Visibility.enum, ['public','unlisted','private']);
  const phone = new RegExp(schemas.Content.properties.phone.pattern);
  const email = new RegExp(schemas.Content.properties.email.pattern);
  assert.ok(phone.test('+998901234567') && !phone.test('+1234;ext=9'));
  assert.ok(email.test('sales+cars@example.com') && !email.test('sales@example.com?bcc=a@b.com'));
});

test('07 public receipt is explicitly detached and limited to local account attribution',()=>{
  assert.deepEqual(Object.keys(schemas.SignatureReceipt.properties).sort(),['proof','signature','revokedAt','commitment','identity','anchor'].sort());
  assert.equal(schemas.SignatureReceipt.properties.identity.const,'local-account');
  assert.equal(schemas.SignatureReceipt.properties.anchor.const,'not-anchored');
  assert.equal(schemas.SignatureBytes.maximum,52428800);
  assert.equal(schemas.SignatureProof.additionalProperties,false);
  assert.ok(!Object.hasOwn(schemas.SignatureProof.properties,'label'));
  assert.ok(!Object.hasOwn(schemas.SignatureProof.properties,'ownerId'));
});
