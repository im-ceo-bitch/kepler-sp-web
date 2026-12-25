import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screen, modal } from '../src/ui/account.mjs';
import { messages, strings } from '../src/core/strings.mjs';
import { changed, contactFile, createClient, displayState, editableDraft, pathFor, toInput, validSlug } from '../src/core/client.mjs';

function fixture(lang='ru') {
  const content={kind:'business',template:'Corporate',title:'Auto & Co',role:'Менеджер',
    bio:'Подбор авто',phone:'+12025550186',email:'cars@example.test'};
  const space={spaceId:'s1',handle:'aziz',slug:'business',owner:true,isDefault:false,
    title:content.title,content,version:7,visibility:'public',publication:null,permissions:['readDraft','edit','publish']};
  return {lang,page:'studio',mode:'system',filter:'all',user:{handle:space.handle},members:[],
    preview:'site',device:'wide',spaces:[space],space,drafts:new Map([['s1',editableDraft(space)]])};
}

test('personal and business account views render across RU, EN and UZ',()=>{
  for(const row of Object.values(messages))assert.ok(row.length===3&&row.every(label=>label.trim()));
  for(const lang of ['ru','en','uz']){
    const state=fixture(lang);
    for(const page of ['register','login','recover','dashboard','spaces','cards','business','people','settings','studio']){
      const html=screen({...state,page});
      assert.equal((html.match(/<h1>/g)||[]).length,1,page);
      assert.doesNotMatch(html,/undefined|<script|<iframe/);
    }
    assert.ok(screen({...state,page:'login'}).includes(strings(lang)('welcome')));
  }
});

test('secrets appear on the acknowledgement screen only, with masked entry fields',()=>{
  const st=fixture(),keys={accessKey:'access-example',recoveryKey:'recovery-example'};
  const html=screen({...st,keys});
  for(const key of Object.values(keys))assert.ok(html.includes(key));
  assert.match(html,/type="checkbox" required/);
  for(const page of ['login','recover','register','settings','studio']){
    const view=screen({...st,page});
    assert.doesNotMatch(view,/access-example|recovery-example/);
    if(['login','recover'].includes(page))assert.match(view,/type="password"/);
  }
  assert.match(modal('delete',st),/name="accessKey"[^>]+type="password"/);
});

test('viewers, editors and publishers have distinct controls',()=>{
  const st=fixture();
  for(const [edit,publish] of [[false,false],[true,false],[false,true],[true,true]]){
    st.space.permissions=['readDraft',...(edit?['edit']:[]),...(publish?['publish']:[])];
    const html=screen(st);
    assert.equal(/<fieldset class="fields" disabled/.test(html),!edit);
    assert.equal(/<fieldset class="audience" disabled/.test(html),!(edit&&publish));
    assert.equal(/data-act="publish"/.test(html),publish);
    assert.equal(/type="submit"/.test(html),edit);
  }
});

test('publication confirmation shows the saved fields and escapes untrusted text',()=>{
  const st=fixture();
  st.space.title=st.space.content.title='"><script>bad</script>';
  st.drafts.set('s1',editableDraft(st.space));
  const dialog=modal('publish',st,'s1');
  for(const text of ['/@aziz/business','Менеджер','Подбор авто','+12025550186','cars@example.test',strings(st.lang)('visPublic')]){
    assert.ok(dialog.includes(text),text);
  }
  for(const html of [dialog,screen(st),screen({...st,page:'spaces'})]){
    assert.match(html,/&lt;script&gt;/);
    assert.doesNotMatch(html,/<script>/);
  }
});

test('dirty content, audience and design remain distinct from the published version',()=>{
  const st=fixture(),draft=st.drafts.get('s1');
  assert.equal(changed(draft),false);
  assert.equal(displayState(st.space),'private');
  for(const [obj,key,next] of [[draft,'visibility','unlisted'],[draft.card,'accent','green'],[draft.card,'bio','Edited']]){
    const original=obj[key];obj[key]=next;
    assert.ok(changed(draft));
    obj[key]=original;
    assert.equal(changed(draft),false);
  }
  st.space.publication={visibility:'public',version:6};
  assert.ok(screen({...st,page:'spaces'}).includes(strings(st.lang)('pending')));
  st.space.archived=true;
  assert.equal(displayState(st.space),'archived');
});

test('only a public default page can omit its slug',()=>{
  const {space}=fixture();
  assert.equal(pathFor(space,'public'),'/@aziz/business');
  space.isDefault=true;
  assert.equal(pathFor(space,'public'),'/@aziz');
  assert.equal(pathFor(space,'unlisted'),'/@aziz/business');
  for(const slug of ['api','xn--name','../app','a?x','a/b']){
    assert.equal(validSlug(slug),false);
    assert.throws(()=>pathFor({...space,slug}),{status:422});
  }
});

test('vCard special characters and line breaks cannot introduce new fields',()=>{
  const value=contactFile({name:'A;B,C\\D\r\nTEL:123',role:'Lead\nURL:fake',kind:'business'},'https://example.test/@aziz');
  const lines=value.split('\r\n');
  assert.ok(lines.includes('FN:A\\;B\\,C\\\\D\\nTEL:123'));
  assert.ok(lines.includes('TITLE:Lead\\nURL:fake'));
  assert.deepEqual(lines.filter(x=>/^(TEL|URL):/.test(x)),['URL:https://example.test/@aziz']);
  assert.ok(value.endsWith('END:VCARD\r\n'));
});

test('session write fencing, stale drafts, and anonymous reads use isolated request headers',async ()=>{
  const calls=[];
  const client=createClient(async(path,opts)=>{
    calls.push({path,...opts});
    if(path==='/v1/session')return Response.json({handle:'aziz',userId:'u1',csrfToken:'sample-token'});
    if(opts.method==='PUT')return Response.json({code:'conflict'},{status:412});
    return Response.json([]);
  });
  const st=fixture(),draft=st.drafts.get('s1');
  const save=()=>client.save('s1',toInput(draft.card,draft.visibility),draft.version);
  await assert.rejects(save,{status:401});
  assert.equal(calls.length,0);
  assert.deepEqual(await client.session(),{handle:'aziz',userId:'u1'});
  draft.card.bio='Unsaved';
  await assert.rejects(save,{status:412});
  assert.equal(calls[1].headers['X-CSRF-Token'],'sample-token');
  assert.equal(calls[1].headers['If-Match'],'"v7"');
  assert.equal(calls[1].credentials,'same-origin');
  st.conflict=true;
  assert.match(screen(st),/data-act="reload"/);
  assert.match(screen(st),/Unsaved/);
  await client.visitor('aziz','business');
  assert.deepEqual(calls.slice(2).map(x=>x.path),['/v1/public/aziz?space=business','/v1/public/aziz/spaces']);
  for(const request of calls.slice(2)){
    assert.equal(request.credentials,'omit');
    assert.equal(request.headers['X-CSRF-Token'],undefined);
    assert.equal(request.cache,'no-store');
  }
  client.forget();
  await assert.rejects(save,{status:401});
});
