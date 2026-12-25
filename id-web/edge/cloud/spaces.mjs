import { isHandle, templates } from '../../src/core/preview.mjs';
import { validSlug } from '../../src/core/client.mjs';
import { AuthError, emailAddress, forbidden, invalid, now, randomToken, readLimited, tokenPattern } from './providers.mjs';
import { conflict, limited, missing } from './store.mjs';

const access = `SELECT s.*,a.handle,s.owner_id=? AS owner,m.edit,m.publish
  FROM spaces s JOIN accounts a ON a.id=s.owner_id AND a.enabled=1
  LEFT JOIN members m ON m.space_id=s.id AND m.account_id=?`;
const visibilityValues = ['public', 'unlisted', 'private'];
const phone = /^\+[1-9][0-9]{6,14}$/;
const cardId = /^[0-9a-f]{32}$/;
const cap = (value, size) => typeof value === 'string' && Array.from(value).length <= size &&
  !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(value);
const plain = (value, size) => cap(value, size) && !/[\t\n]/.test(value);
const fields = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => allowed.includes(key));
const opt = (value, validate) => value === undefined || validate(value);
const safeLink = value => typeof value === 'string' && value.length <= 500 &&
  /^https:\/\/(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:[/?#][^\s\\\x00-\x1f\x7f-\x9f]*)?$/i.test(value);
const safeEmail = value => {
  try { emailAddress(value); return value.trim() === value; } catch { return false; }
};
const design = {
  profileTheme: ['template', 'light', 'dark', 'system'], accent: ['template', 'red', 'blue', 'violet', 'green', 'gold', 'mono'],
  cover: ['art', 'soft', 'none'], corners: ['rounded', 'square'], surface: ['solid', 'glass']
};

function section(value) {
  if (!fields(value, ['kind', 'title', 'description', 'role', 'url', 'phone', 'email', 'image']) ||
      !['text', 'link', 'person', 'contact', 'photo'].includes(value.kind) ||
      !cap(value.title, 120) || !value.title.trim() || !opt(value.description, text => cap(text, 600))) return false;
  const contact = ['person', 'contact'].includes(value.kind);
  return opt(value.role, role => cap(role, 80) && (!role || value.kind === 'person')) &&
    (value.kind === 'link' ? safeLink(value.url) : !value.url) &&
    opt(value.phone, number => typeof number === 'string' && (!number || contact && phone.test(number))) &&
    opt(value.email, email => typeof email === 'string' && (!email || contact && safeEmail(email))) &&
    opt(value.image, id => ['photo','person'].includes(value.kind) && typeof id === 'string' && tokenPattern.test(id)) &&
    (value.kind !== 'photo' || !!value.image) &&
    (value.kind !== 'contact' || !!(value.phone || value.email));
}

function studio(value) {
  const color = text => typeof text === 'string' && /^#[0-9a-f]{6}$/i.test(text);
  return fields(value, ['avatar','coverImage','backgroundImage','primaryColor','accentColor','blur','showBio','showContacts','sections']) &&
    ['avatar','coverImage','backgroundImage'].every(field=>opt(value[field], id=>typeof id==='string' && tokenPattern.test(id))) &&
    opt(value.primaryColor, color) && opt(value.accentColor, color) &&
    opt(value.blur, n => Number.isInteger(n) && n >= 0 && n <= 24) &&
    opt(value.showBio, b => typeof b === 'boolean') && opt(value.showContacts, b => typeof b === 'boolean') &&
    opt(value.sections, list => Array.isArray(list) && list.length <= 16 && list.every(section));
}

function content(value) {
  return fields(value, ['title', 'template', 'bio', 'design', 'kind', 'role', 'phone', 'email', 'studio']) &&
    cap(value.title, 120) && !!value.title.trim() && templates.includes(value.template) &&
    opt(value.kind, kind => ['business', 'personal'].includes(kind)) &&
    opt(value.role, role => plain(role, 80) && !!role && role.trim() === role) &&
    opt(value.bio, bio => cap(bio, 1000)) && opt(value.phone, number => typeof number === 'string' && phone.test(number)) &&
    opt(value.email, safeEmail) && opt(value.studio, studio) &&
    opt(value.design, current => fields(current, Object.keys(design)) &&
      Object.entries(design).every(([name, values]) => values.includes(current[name])));
}

function permissions(edit, publish) {
  return ['readDraft', ...(edit ? ['edit'] : []), ...(publish ? ['publish'] : [])];
}
function snapshot(row) { return { handle: row.handle, space: row.slug, content: JSON.parse(row.public_content) }; }
function summary(row) {
  const data = JSON.parse(row.content);
  return { spaceId: row.id, title: data.title, content: data, handle: row.handle, slug: row.slug,
    isDefault: !!row.is_default, owner: !!row.owner, ...(row.owner ? { archived: !!row.archived } : {}),
    permissions: permissions(!row.archived && (row.owner || row.edit), !row.archived && (row.owner || row.publish)),
    version: row.version, visibility: row.visibility,
    publication: row.public_version === null ? null : { version: row.public_version, visibility: row.public_visibility } };
}
function draft(row, response) {
  return response({ version: row.version, draft: { content: JSON.parse(row.content), visibility: row.visibility } },
    200, { etag: '"v' + row.version + '"' });
}
function find(store, session, id, ownerOnly = false, archived = false) {
  const row = store.row(access + ' WHERE s.id=? AND (s.owner_id=? OR m.account_id=?)',
    session.account_id, session.account_id, id, session.account_id, session.account_id);
  if (!row || (ownerOnly && !row.owner) || (row.archived && !archived)) throw missing();
  return row;
}
function withWrite(store, session, handler) {
  return store.transaction(() => {
    store.session(session.token_hash);
    store.budget('workspace:write:' + session.account_id, 100, 60, now());
    return handler();
  });
}
function publicContent(data) {
  const value = JSON.parse(data);
  if (value.studio && value.design?.cover === 'none') delete value.studio.coverImage;
  if (value.studio?.showBio === false) delete value.bio;
  if (value.studio?.showContacts === false) {
    delete value.email;
    delete value.phone;
    for (const item of value.studio.sections || []) {
      delete item.phone;
      delete item.email;
    }
    value.studio.sections = (value.studio.sections || []).filter(item => item.kind !== 'contact');
  }
  return JSON.stringify(value);
}
function assetIds(content) {
  const studio = content.studio || {};
  return [studio.avatar, studio.coverImage, studio.backgroundImage, ...(studio.sections || []).map(item => item.image)].filter(Boolean);
}
function imageResponse(row) {
  if (!row) throw missing();
  return new Response(row.body, { headers: { 'content-type': 'image/jpeg',
    'content-disposition': 'inline; filename="photo.jpg"' } });
}
async function photos(store, request, session, ctx, [, space, asset]) {
  const { method, response, images } = ctx;
  const row = find(store, session, space);
  if (method === 'GET' && asset) {
    return imageResponse(store.row('SELECT body FROM studio_assets WHERE space_id=? AND id=?', space, asset));
  }
  if (method !== 'POST' || asset) throw missing();
  if (!(row.owner || row.edit)) throw forbidden();
  if (request.headers.get('content-type') !== 'application/octet-stream') throw new AuthError(415, 'unsupported_media_type');
  if (!images) throw new AuthError(503, 'media_unavailable');
  const maxBytes = 2_000_000;
  const bytes = await readLimited(request, maxBytes);
  if (!bytes.length) throw invalid();
  const input = new Blob([bytes]);
  store.transaction(() => {
    store.session(session.token_hash);
    store.budget('image:account:' + session.account_id, 20, 86400, now(), true);
    store.budget('image:global', 3500, 31 * 86400, now(), true);
  });
  let details;
  try {
    details = await images.info(input.stream());
  } catch {
    throw invalid();
  }
  if (!['image/jpeg','image/png','image/webp'].includes(details.format) ||
      !Number.isSafeInteger(details.width) || !Number.isSafeInteger(details.height) ||
      Math.min(details.width, details.height) < 1 || Math.max(details.width, details.height) > 1600 ||
      details.width * details.height > 1_500_000) throw invalid();
  let jpeg;
  try {
    const output = (await images.input(input.stream()).transform({ metadata: 'none' })
      .output({ format: 'image/jpeg', quality: 86, anim: false })).response();
    if (!output.ok || output.headers.get('content-type') !== 'image/jpeg') throw invalid();
    jpeg = await readLimited(output, maxBytes);
  } catch {
    throw new AuthError(503, 'media_unavailable');
  }
  return withWrite(store, session, () => {
    const current = find(store, session, space);
    if (!(current.owner || current.edit)) throw forbidden();
    const timestamp = now();
    store.sweepAssets(timestamp);
    const used = store.row('SELECT count(*) AS count,coalesce(sum(length(body)),0) AS size FROM studio_assets WHERE space_id=?', space);
    const perOwner = store.row(`SELECT coalesce(sum(length(a.body)),0) AS size FROM studio_assets a
      JOIN spaces s ON s.id=a.space_id WHERE s.owner_id=?`, current.owner_id);
    if (used.count >= 64 || used.size + jpeg.length > 16 * 1024 * 1024 || perOwner.size + jpeg.length > 64 * 1024 * 1024) throw limited();
    const id = randomToken();
    store.exec('INSERT INTO studio_assets VALUES (?,?,?,?)', id, space, jpeg.buffer, timestamp + 86400);
    return response({ id, contentType: 'image/jpeg', stagedFor: 86400 }, 201);
  });
}

export function publicSpace(store, url) {
  const asset = /^\/v1\/public\/([a-z0-9-]+)\/([a-z0-9-]+)\/assets\/([0-9a-f]{64})$/.exec(url.pathname);
  if (asset && !url.search) {
    const [, handle, slug, id] = asset;
    const space = store.row(`SELECT s.id,s.public_content FROM spaces s JOIN accounts a ON a.id=s.owner_id AND a.enabled=1
      WHERE a.handle=? AND s.slug=? AND s.archived=0 AND s.public_visibility IN ('public','unlisted')`, handle, slug);
    if (!space || !assetIds(JSON.parse(space.public_content)).includes(id)) throw missing();
    return imageResponse(store.row('SELECT body FROM studio_assets WHERE space_id=? AND id=?', space.id, id));
  }
  const [, , , handle, leaf, ...extra] = url.pathname.split('/');
  if (extra.length) throw missing();
  const visible = `SELECT s.slug,s.is_default,s.public_content,a.handle FROM spaces s
    JOIN accounts a ON a.id=s.owner_id AND a.enabled=1 WHERE s.archived=0`;
  if (handle === 'cards' && cardId.test(leaf || '') && !url.search) {
    const row = store.row(visible + ` AND s.public_visibility IN ('public','unlisted')
       AND EXISTS (SELECT 1 FROM cards c WHERE c.space_id=s.id AND c.id=? AND c.revoked=0)`, leaf);
    if (!row) throw missing();
    return Response.json(snapshot(row));
  }
  if (!isHandle(handle)) throw missing();
  if (leaf === 'spaces' && !url.search) {
    const rows = store.all(visible + " AND s.public_visibility='public' AND a.handle=? ORDER BY s.is_default DESC,s.slug", handle);
    if (!rows.length) throw missing();
    return Response.json(rows.map(row => ({ slug: row.slug, title: JSON.parse(row.public_content).title, isDefault: !!row.is_default })));
  }
  const slug = url.searchParams.get('space');
  if (leaf || (slug !== null && !validSlug(slug))) throw missing();
  const row = slug === null
    ? store.row(visible + " AND a.handle=? AND s.is_default=1 AND s.public_visibility='public'", handle)
    : store.row(visible + " AND a.handle=? AND s.slug=? AND s.public_visibility IN ('public','unlisted')", handle, slug);
  if (!row) throw missing();
  return Response.json(snapshot(row));
}

export async function workspace(store, request, session, ctx) {
  const { method, path, jsonBody, object, response, empty } = ctx;
  const account = session.account_id;
  const asset = /^\/v1\/spaces\/([A-Za-z0-9_-]{1,128})\/assets(?:\/([0-9a-f]{64}))?$/.exec(path);
  if (asset) return photos(store, request, session, ctx, asset);
  if (path === '/v1/spaces') {
    if (method === 'GET') return response(store.all(access + `
      WHERE s.owner_id=? OR (m.account_id=? AND s.archived=0)
      ORDER BY owner DESC,s.archived,s.is_default DESC,a.handle,s.slug LIMIT 128`, account, account, account, account).map(summary));
    if (method === 'POST') {
      const data = object(await jsonBody(request), ['slug', 'content']);
      if (!validSlug(data.slug) || !content(data.content) || assetIds(data.content).length) throw invalid();
      return withWrite(store, session, () => {
        const { count } = store.row('SELECT count(*) AS count FROM spaces WHERE owner_id=?', account);
        if (count >= 32) throw limited();
        const id = randomToken();
        if (!store.exec(`INSERT INTO spaces (id,owner_id,slug,is_default,content) VALUES (?,?,?,?,?)
          ON CONFLICT(owner_id,slug) DO NOTHING`, id, account, data.slug, Number(count === 0), JSON.stringify(data.content)).rowsWritten) throw conflict();
        return response(summary(find(store, session, id)), 201);
      });
    }
  }

  const match = /^\/v1\/spaces\/([A-Za-z0-9_-]{1,128})\/(draft|publish|unpublish|archive|restore|cards|members)(?:\/([a-z0-9-]+))?$/.exec(path);
  if (!match) throw missing();
  const [, id, action, target] = match;
  if (action === 'draft' && !target) {
    if (method === 'GET') return draft(find(store, session, id), response);
    if (method === 'PUT') {
      const input = object(await jsonBody(request), ['content', 'visibility']);
      const expected = /^"v([1-9][0-9]*)"$/.exec(request.headers.get('if-match') || '');
      if (!expected) throw new AuthError(428, 'precondition_required');
      if (!visibilityValues.includes(input.visibility) || !content(input.content)) throw invalid();
      return withWrite(store, session, () => {
        const row = find(store, session, id);
        if (!(row.owner || row.edit) || (!(row.owner || row.publish) && row.visibility !== input.visibility)) throw forbidden();
        if (row.version !== Number(expected[1])) throw new AuthError(412, 'stale');
        if (assetIds(input.content).some(asset => !store.row('SELECT 1 FROM studio_assets WHERE space_id=? AND id=?', id, asset))) throw invalid();
        const data = JSON.stringify(input.content);
        if (row.content !== data || row.visibility !== input.visibility) {
          store.exec('UPDATE spaces SET version=version+1,content=?,visibility=? WHERE id=?', data, input.visibility, id);
        }
        return draft(find(store, session, id), response);
      });
    }
  }
  if (['publish', 'unpublish', 'archive', 'restore'].includes(action) && method === 'POST' && !target) {
    const { expectedVersion } = object(await jsonBody(request), ['expectedVersion']);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw invalid();
    return withWrite(store, session, () => {
      const lifecycle = action === 'archive' || action === 'restore';
      const row = find(store, session, id, lifecycle, lifecycle);
      if (!(row.owner || row.publish)) throw forbidden();
      if (row.version !== expectedVersion) throw conflict();
      if (action === 'publish') {
        store.exec('UPDATE spaces SET public_content=?,public_visibility=visibility,public_version=version WHERE id=?',
          publicContent(row.content), id);
        return response({ version: expectedVersion, visibility: row.visibility });
      }
      if (lifecycle && (row.is_default || row.archived === Number(action === 'archive'))) throw conflict();
      if (lifecycle) {
        store.exec(`UPDATE spaces SET archived=?,version=version+1, visibility='private',
          public_content=NULL,public_visibility=NULL,public_version=NULL WHERE id=?`, Number(action === 'archive'), id);
      } else if (row.public_version !== null) {
        store.exec(`UPDATE spaces SET version=version+1,
          public_content=NULL,public_visibility=NULL,public_version=NULL WHERE id=?`, id);
      }
      return empty();
    });
  }
  if (action === 'members') {
    find(store, session, id, true);
    if (!target && method === 'GET') return response(store.all(`SELECT a.handle,m.edit,m.publish FROM members m
      JOIN accounts a ON a.enabled=1 AND a.id=m.account_id WHERE m.space_id=? ORDER BY a.handle`, id)
      .map(row => ({ handle: row.handle, permissions: permissions(row.edit, row.publish) })));
    if (!isHandle(target) || target === session.handle) throw invalid();
    if (method === 'PUT' || method === 'DELETE') {
      const data = method === 'PUT' ? object(await jsonBody(request), ['edit', 'publish']) : null;
      if (data && (typeof data.edit !== 'boolean' || typeof data.publish !== 'boolean')) throw invalid();
      return withWrite(store, session, () => {
        find(store, session, id, true);
        const member = store.row('SELECT id FROM accounts WHERE handle=? AND enabled=1', target);
        if (!member) throw missing();
        if (!data) {
          store.exec('DELETE FROM members WHERE space_id=? AND account_id=?', id, member.id);
          return empty();
        }
        const { count } = store.row('SELECT count(*) AS count FROM members WHERE space_id=?', id);
        if (count >= 32 && !store.row('SELECT 1 FROM members WHERE space_id=? AND account_id=?', id, member.id)) throw limited();
        store.exec(`INSERT INTO members VALUES (?,?,?,?) ON CONFLICT(space_id,account_id) DO UPDATE SET
          edit=excluded.edit,publish=excluded.publish`, id, member.id, Number(data.edit), Number(data.publish));
        return response({ handle: target, permissions: permissions(data.edit, data.publish) });
      });
    }
  }
  if (action === 'cards') {
    find(store, session, id, true, true);
    if (!target && method === 'GET') return response(store.all(`SELECT id,label,created_at AS createdAt,revoked
      FROM cards WHERE space_id=? ORDER BY revoked,created_at DESC,id`, id).map(card => ({ ...card, revoked: !!card.revoked })));
    if (!target && method === 'POST') {
      const { label } = object(await jsonBody(request), ['label']);
      if (!plain(label, 60) || !label.trim()) throw invalid();
      return withWrite(store, session, () => {
        const row = find(store, session, id, true);
        if (!['public', 'unlisted'].includes(row.public_visibility)) throw conflict();
        const counts = store.row('SELECT count(*) AS total,coalesce(sum(1-revoked),0) AS active FROM cards WHERE space_id=?', id);
        if (counts.total >= 64 || counts.active >= 10) throw limited();
        const item = { id: randomToken().slice(0, 32), label: label.trim(), createdAt: now(), revoked: false };
        store.exec('INSERT INTO cards (id,space_id,label,created_at) VALUES (?,?,?,?)', item.id, id, item.label, item.createdAt);
        return response(item, 201);
      });
    }
    if (method === 'DELETE' && cardId.test(target || '')) {
      return withWrite(store, session, () => {
        find(store, session, id, true, true);
        if (!store.exec('UPDATE cards SET revoked=1 WHERE id=? AND space_id=?', target, id).rowsWritten) throw missing();
        return empty();
      });
    }
  }
  throw missing();
}
