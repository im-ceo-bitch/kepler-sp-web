import {test} from 'node:test';
import assert from 'node:assert/strict';
import {blankSection,studioFrom,studioInput,studioError,mediaURL,safeHTTPS,moveSection,contrastInk} from '../src/core/studio.mjs';
import {toCard,toInput,editableDraft,changed,createClient} from '../src/core/client.mjs';
import {screen,modal} from '../src/ui/account.mjs';
import {profileSurface} from '../src/ui/design.mjs';
import {strings} from '../src/core/strings.mjs';
const image='a'.repeat(64);
const space={spaceId:'space-a',handle:'aziz',slug:'auto',owner:true,isDefault:false,visibility:'public',version:2,publication:null,permissions:['readDraft','edit','publish'],title:'Umar Auto',content:{title:'Umar Auto',template:'Corporate',kind:'business'}};
function make(){
  const s=structuredClone(space);
  s.content.studio={avatar:image,coverImage:image,backgroundImage:image,blur:16,primaryColor:'#111111',accentColor:'#EFAF44',showContacts:false,showBio:false,sections:[
    {...blankSection('person'),title:'Manager <b>',role:'Sales',description:'Consultations',phone:'+998901234567',image},
    {...blankSection('link'),title:'Catalog',url:'https://example.org/cars'},
    {...blankSection('photo'),title:'Showroom',image},
    {...blankSection('text'),title:'About',description:'<script>bad</script>'},
    {...blankSection('contact'),title:'Finance',email:'finance@example.org'}
  ]};
  s.content.phone='+998901234568';s.content.bio='Secret description';s.content.email='private@example.org';
  return s;
}
test('studio round-trip preserves all typed fields and independent spaces',()=>{
  const s=make(),draft=editableDraft(s),copy=editableDraft(s);
  assert.equal(changed(draft),false);assert.equal(studioError(draft.card.studio),null);
  const result=toInput(draft.card,draft.visibility).content.studio;
  assert.equal(result.coverImage,image);assert.equal(result.sections.length,5);assert.equal(result.showContacts,false);
  assert.deepEqual(studioFrom(result),draft.card.studio);
  assert.equal(studioInput(studioFrom()),undefined);
  assert.ok(moveSection(draft.card.studio.sections,4,0));
  assert.equal(draft.card.studio.sections[0].title,'Finance');
  assert.equal(copy.card.studio.sections[0].title,'Manager <b>');assert.equal(changed(draft),true);
  assert.ok(!moveSection(draft.card.studio.sections,0,-1));
});
test('links and media paths are constrained to the intended source',()=>{
  for(const url of ['javascript:alert(1)','//other.example','https://example.org@other.example','https://example.org\\@other.example','https://example.org:8080/','data:text/html,hi'])assert.equal(safeHTTPS(url),false,url);
  assert.ok(safeHTTPS('https://example.org/catalog?q=car#top'));
  const s=make(),c=toCard(s);
  assert.equal(mediaURL(c,image),'/v1/spaces/space-a/assets/'+image);
  assert.equal(mediaURL({...c,publicMedia:true},image),'/v1/public/aziz/auto/assets/'+image);
  assert.equal(mediaURL(c,'https://example.org/x'),'');
});
test('only selected data renders, escaped, with public photo paths and active contacts',()=>{
  const s=make(),card=toCard({...s,publicMedia:true}),t=strings('en');
  const html=profileSurface(card,card.kind,t);
  assert.match(html,/Manager &lt;b&gt;/);
  assert.match(html,/&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>|Secret description|private@example.org|\+998901234568|\/v1\/spaces\//);
  assert.match(html,/\/v1\/public\/aziz\/auto\/assets\//);
  assert.match(html,/href="tel:\+998901234567"/);
  assert.match(html,/href="https:\/\/example.org\/cars"/);
  const preview=profileSurface(toCard(s),card.kind,t,{preview:true});
  assert.doesNotMatch(preview,/href="https:|href="tel:/);
});
test('all three locales render real Studio controls and publication disclosure',()=>{
  for(const lang of ['ru','en','uz']){
    const s=make(),st={lang,mode:'system',page:'studio',user:{handle:'aziz'},spaces:[s],space:s,drafts:new Map([[s.spaceId,editableDraft(s)]]),preview:'site',device:'wide',filter:'all'};
    const html=screen(st);assert.doesNotMatch(html,/undefined|<script>/);
    for(const field of ['avatar','coverImage','backgroundImage','section-0','section-2'])assert.ok(html.includes('data-photo-target="'+field+'"'));
    assert.equal((html.match(/data-item="/g)||[]).length,5);
    const disclosure=modal('publish',st,s.spaceId);
    assert.match(disclosure,/finance@example.org/);assert.doesNotMatch(disclosure,/private@example.org|Secret description/);
    assert.match(disclosure,/Manager &lt;b&gt;/);
  }
});
test('invalid sections fail before saving and custom colors have black or white ink',()=>{
  const s=studioFrom();s.sections.push(blankSection('photo'));assert.equal(studioError(s),'sectionInvalid');
  s.sections[0].title='Image';assert.equal(studioError(s),'photoRequired');
  s.sections[0].image=image;assert.equal(studioError(s),null);
  s.sections.push({...blankSection('link'),title:'Visit',url:'javascript:alert(1)'});assert.equal(studioError(s),'linkInvalid');
  assert.equal(contrastInk('#ffffff'),'#000000');assert.equal(contrastInk('#151515'),'#ffffff');
});
test('photo uploads use a raw blob, the authenticated CSRF header and same origin',async()=>{
  const calls=[];
  const client=createClient(async(path,options)=>{
    calls.push({path,options});
    return Response.json(path.endsWith('/session')?{csrfToken:'valid',handle:'aziz',userId:'u'}:{id:image,contentType:'image/jpeg'});
  });
  const blob=new Blob(['test-photo']);
  await assert.rejects(client.upload('space-a',blob),{status:401});
  await client.session();assert.equal((await client.upload('space-a',blob)).id,image);
  const hit=calls[1];assert.equal(hit.path,'/v1/spaces/space-a/assets');
  assert.equal(hit.options.body,blob);assert.equal(hit.options.headers['Content-Type'],'application/octet-stream');
  assert.equal(hit.options.headers['X-CSRF-Token'],'valid');assert.equal(hit.options.credentials,'same-origin');
});
