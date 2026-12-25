import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { copy, languages, initialLanguage, translator } from '../src/core/locale.mjs';
import { demoSpaces, templates, isHandle, validCard, previewPage } from '../src/core/preview.mjs';
import { view } from '../src/ui/views.mjs';

function fixture(lang='ru') {
  const data = demoSpaces();
  return { lang, data, filter:0, mode:'system', selected:'personal',
    drafts:{personal:{...data.personal},business:{...data.business}} };
}
const paths = ['/', '/templates', '/app', '/app/spaces', '/app/cards', '/app/business',
  '/app/settings', '/app/spaces/personal/edit', '/app/spaces/business/edit', '/@aziz', '/@umar'];

test('all language columns are present, including automatic preference and fallback', () => {
  assert.deepEqual(languages, ['ru', 'en', 'uz']);
  assert.equal(initialLanguage(['es', 'uz-Latn-UZ','en']), 'uz');
  assert.equal(initialLanguage(['EN-us']), 'en');
  assert.equal(initialLanguage([]), 'ru');
  for (const [key, labels] of Object.entries(copy)) {
    assert.equal(labels.length, languages.length, key);
    languages.forEach((l,i) => {
      assert.ok(labels[i].trim());
      assert.equal(translator(l)(key),labels[i]);
    });
  }
});

test('every preview has a heading and its links stay in the available local views', () => {
  for (const lang of languages) {
    const s = fixture(lang);
    for (const path of paths) {
      const page = previewPage('#'+path,s.data);
      assert.ok(page,path);
      const html = view(page,s);
      assert.equal((html.match(/<h1>/g)||[]).length,1,path);
      assert.doesNotMatch(html,/undefined|<iframe|<script|<form[^>]* action=|(?:href|src)="(?:https?:|\/\/)/);
      const identifiers = [...html.matchAll(/ id="([^"]+)"/g)].map(x=>x[1]);
      assert.equal(identifiers.length,new Set(identifiers).size);
      for (const [,href] of html.matchAll(/ href="([^"]+)"/g)) {
        assert.ok(href.startsWith('#/'));
        assert.ok(previewPage(href,s.data),href);
      }
    }
  }
});

test('inactive routes, unknown owners and unknown spaces return a local fallback', () => {
  const s=fixture();
  for (const hash of ['#/store','#/start','#/sign-in','#/pricing','#/app/signature',
    '#/@aziz/private','#/@unknown','#/app/spaces/foo/edit','#/app?x=1','#//host']) {
    assert.equal(previewPage(hash,s.data),null,hash);
  }
  assert.equal(previewPage('',s.data).key,'home');
  assert.match(view(null,s), /class="wrap missing"/);
  s.data.personal.handle='aziz-01';
  assert.equal(previewPage('#/@aziz',s.data),null);
  assert.equal(previewPage('#/@aziz-01',s.data).space,'personal');
  assert.equal(previewPage('#/@umar',s.data).space,'business');
});

test('draft and showcase stay separate from the applied card and other fixtures', () => {
  const s=fixture();
  s.drafts.personal.name='Draft';
  s.showcase='Pure';
  const show = path=>view(previewPage('#'+path,s.data),s);
  assert.match(show('/'), /data-art="Pure"/);
  assert.match(show('/app/spaces/personal/edit'), /Draft/);
  assert.doesNotMatch(show('/@aziz'), /Draft|type-Pure/);
  assert.match(show('/@umar'), /Umar Auto/);
  s.data.personal.name='Local';
  assert.equal(demoSpaces().personal.name,'Aziz Kodirov');
});

test('each of the six templates has styles and belongs to exactly one gallery filter', async () => {
  const s=fixture();
  const css=await readFile(new URL('../src/app.css',import.meta.url),'utf8');
  const visible = filter => {
    s.filter=filter;
    const html=view({key:'templates'},s);
    return Array.from(html.matchAll(/data-template="([^"]+)"/g),m=>m[1]);
  };
  assert.equal(templates.length,6);
  assert.deepEqual(visible(0),templates);
  assert.deepEqual([...visible(1),...visible(2)].sort(),[...templates].sort());
  for (const name of templates) assert.ok(css.includes('.type-'+name+' {'),name);
  assert.match(css,/--accent: #d92d2b;/);
  assert.ok(css.includes('prefers-reduced-motion:reduce'));
});

test('handle, label and template validation follows the local preview rules', () => {
  for (const bad of ['', 'ceo','id','api','xn--brand','W','-x','x-','a.b','кириллица',
    'a#x','a/','abc\n','a'.repeat(64),null]) assert.equal(isHandle(bad),false,String(bad));
  for (const good of ['aziz','umar-auto','a','a'.repeat(63)]) assert.ok(isHandle(good));
  const card=demoSpaces().personal;
  assert.ok(validCard(card));
  for (const changes of [{name:'   '},{name:'Z'.repeat(41)},{template:'Other'},{handle:'id'}]) {
    assert.equal(validCard({...card,...changes}),false);
  }
});

test('names are escaped in text and attribute contexts, even in unfinished forms', () => {
  const s=fixture();
  s.data.personal.name='"><img src=x onerror=alert(1)>';
  s.drafts.personal={...s.data.personal,handle:'"><script>bad</script>'};
  for (const path of paths) {
    const html=view(previewPage('#'+path,s.data),s);
    assert.doesNotMatch(html, /<img src=x|<script>|value=""><img/);
  }
});

test('the reference mark and the original brand assets are byte-identical', async () => {
  const asset = name=>readFile(new URL('../src/assets/'+name,import.meta.url));
  const digest=createHash('sha256').update(await asset('SpyderSignature-v1.svg')).digest('hex');
  assert.equal(digest,'5a43951db773d5f882d39336877b45fb380f1c91dcf74004c51b60ee4f1bafae');
  for (const file of ['spyder-symbol-white.png','spyder-symbol-black.png','founder.webp','favicon-48.png']) {
    const folder=file==='founder.webp'?'ceo/assets/':'assets/';
    assert.deepEqual(await asset(file),await readFile(new URL('../../site/'+folder+file,import.meta.url)));
  }
});
