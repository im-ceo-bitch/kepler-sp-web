import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { demoSpaces, designOf, designOptions, templates, validCard, previewPage } from '../src/core/preview.mjs';
import { translator, languages } from '../src/core/locale.mjs';
import { profileSurface, statePanel } from '../src/ui/design.mjs';
import { view, studioPreview } from '../src/ui/views.mjs';

const fixture = lang => {
  const data = demoSpaces();
  return {lang, data, drafts:{personal:{...data.personal},business:{...data.business}},
    selected:'personal', filter:0, mode:'system', previewType:'site', previewDevice:'wide'};
};

test('presentation settings have finite values, safe defaults and independent space instances', () => {
  const {personal,business}=demoSpaces();
  for (const [key,values] of Object.entries(designOptions)) {
    assert.equal(designOf({})[key],values[0]);
    assert.equal(designOf({[key]:'"><img src=x>'})[key],values[0]);
    assert.equal(validCard({...personal,[key]:'invalid'}),false);
    for (const value of values) assert.ok(validCard({...personal,[key]:value}),key);
    personal[key]=values.at(-1);
    assert.equal(business[key],values[0]);
  }
  assert.equal(validCard({...personal,bio:'a'.repeat(161)}),false);
  assert.equal(validCard({...personal,bio:123}),false);
  assert.ok(validCard({...personal,bio:'Описание'}));
});

test('all six layouts share the identity renderer and distinguish site theme from the cabinet', async () => {
  const s=fixture('ru');
  const t=translator(s.lang);
  const css=await readFile(new URL('../src/design.css',import.meta.url),'utf8');
  for (const template of templates) {
    s.drafts.personal={...s.data.personal,template,profileTheme:'light',accent:'green',cover:'none',corners:'square',surface:'glass',bio:'Draft description'};
    const html=studioPreview(t,s,'personal');
    assert.match(html,new RegExp('layout-'+template));
    for (const [key,val] of Object.entries({'profile-theme':'light',accent:'green',cover:'none',corners:'square',surface:'glass'})) {
      assert.ok(html.includes('data-'+key+'="'+val+'"'));
    }
    assert.match(html,/Draft description/);
    assert.doesNotMatch(view(previewPage('#/@aziz',s.data),s),/Draft description|data-accent="green"/);
    assert.match(css,new RegExp('\\.layout-'+template+' \\.profile-grid'));
    s.data.personal={...s.drafts.personal};
    assert.match(view(previewPage('#/@aziz',s.data),s),/Draft description/);
    s.data.personal=demoSpaces().personal;
  }
  assert.equal(s.mode,'system');
});

test('all localized component-state controls and editor choices render without external links', () => {
  for(const lang of languages){
    const s=fixture(lang),t=translator(lang);
    for(const kind of ['ready','loading','empty','errorState','offline']){
      s.kitState=kind;
      const html=view(previewPage('#/design',s.data),s);
      assert.ok(html.includes(t(kind)));
      assert.ok(html.includes('data-state="'+kind+'"'));
      assert.match(html,/<dialog id="kit-dialog"/);
      assert.match(statePanel(kind,t),/role="status"/);
      assert.equal((html.match(/<h1>/g)||[]).length,1);
    }
    const html=view({key:'studio',space:'business'},s);
    for(const key of Object.keys(designOptions)) assert.ok(html.includes('data-pref="'+key+'"'));
    assert.match(html,/data-preview="site"/);
    assert.match(html,/data-preview="card"/);
    assert.match(html,/data-action="jump-editor"/);
    assert.match(html,/maxlength="160"/);
    assert.doesNotMatch(html,/undefined|<iframe|<script|(?:src|href)="https?:/);
  }
});

test('public and preview descriptions and unfinished handles do not inject markup or URLs', () => {
  const t=translator('ru');
  const card={...demoSpaces().personal, name:'"><script>x</script>',handle:'bad"><img src=x>',bio:'<img src=x onerror=alert(1)>',accent:'"><script>x</script>'};
  const html=profileSurface(card,'personal',t,{preview:true});
  assert.doesNotMatch(html,/<script>|<img src=x|data-accent=""><script>/);
  assert.match(html,/…\.spyder\.ac/);
  assert.match(html,/data-accent="template"/);
  assert.match(html,/&lt;img src=x/);
});

test('offline export embeds only local assets, verifies its CSP hashes and refuses overwrite', async t => {
  const { mkdtemp, rm }=await import('node:fs/promises');
  const { tmpdir }=await import('node:os');
  const { join }=await import('node:path');
  const { spawnSync }=await import('node:child_process');
  const { createHash }=await import('node:crypto');
  const { fileURLToPath }=await import('node:url');
  const directory=await mkdtemp(join(tmpdir(),'spyder-export-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const file=join(directory,'preview.html');
  const script=fileURLToPath(new URL('../scripts/export-preview.mjs',import.meta.url));
  const run=()=>spawnSync(process.execPath,[script,file],{encoding:'utf8'});
  assert.equal(run().status,0);
  const html=await readFile(file,'utf8');
  for(const tag of ['script','style']){
    const items=[...html.matchAll(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>','g'))];
    assert.equal(items.length,1);
    assert.ok(html.includes("'sha256-"+createHash('sha256').update(items[0][1]).digest('base64')+"'"));
  }
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/<script [^>]*src=|<link rel="stylesheet"|src="assets\//);
  assert.notEqual(run().status,0);
  assert.equal(await readFile(file,'utf8'),html);
});
