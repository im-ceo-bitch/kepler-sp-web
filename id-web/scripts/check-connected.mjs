// Exercise the UI's real client and the prebuilt Rust binary with an isolated DB.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './connected.mjs';
import { createClient, pathFor, toCard, toInput } from '../src/core/client.mjs';

const dataDir=await mkdtemp(join(tmpdir(),'spyder-id-connected-'));
let server;

// Simulate browser cookie handling separately for each test user. Never print credentials.
function browser(){
  let cookie='';
  return createClient(async (path,options)=>{
    const {origin}=server;
    const headers={...options.headers};
    if(options.method!=='GET')headers.Origin=origin;
    if(cookie&&options.credentials!=='omit')headers.Cookie=cookie;
    const response=await fetch(origin+path,{...options,headers});
    assert.equal(response.headers.get('cache-control'),'no-store');
    const value=response.headers.get('set-cookie');
    if(value){
      assert.ok(value.startsWith('spyder_local_session_'+new URL(origin).port+'='));
      assert.ok(value.includes('Path=/v1')&&value.includes('HttpOnly')&&value.includes('SameSite=Strict'));
      cookie=value.includes('Max-Age=0')?'':value.split(';')[0];
    }
    return response;
  });
}
const rejected=(action,status)=>assert.rejects(action,e=>e.status===status);

try{
  server=await launch({port:0,dataDir});
  const handle='pilot-one';
  const owner=browser(), member=browser(), visitor=browser();
  await rejected(owner.session(),401);
  const {user,keys}=await owner.sign('register',{handle,title:'Азиз'});
  assert.ok(user.handle===handle&&keys.accessKey&&keys.recoveryKey);
  assert.ok((await owner.session()).userId===user.userId);
  await member.sign('register',{handle:'pilot-two',title:'Другой владелец'});
  const [personal]=await owner.spaces();
  assert.equal(personal.isDefault,true);
  assert.equal(personal.visibility,'private');
  await rejected(visitor.visitor(handle),404);
  const input=toInput({...toCard(personal),accent:'green',bio:'Публичная версия',phone:'+12025550186'},'public');
  // A small generated PNG (no private data). Exercise real binary upload through the gateway.
  const image=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGUExURTSKcv///wBSGkIAAAABYktHRAH/Ai3eAAAAB3RJTUUH6gwZDDEpHh8B6gAAAAtJREFUCNdjYEAFAAAQAAGhxSHBAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTI1VDEyOjQ5OjQxKzAwOjAwUnlFLwAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0yNVQxMjo0OTo0MSswMDowMCMk/ZMAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMjVUMTI6NDk6NDErMDA6MDB0MdxMAAAAAElFTkSuQmCC','base64')],{type:'image/png'});
  await rejected(member.upload(personal.spaceId,image),404);
  const asset=await owner.upload(personal.spaceId,image);
  assert.match(asset.id,/^[a-f0-9]{64}$/);
  const publicPhoto=()=>fetch(server.origin+'/v1/public/'+handle+'/personal/assets/'+asset.id);
  assert.equal((await publicPhoto()).status,404);
  input.content.studio={avatar:asset.id,primaryColor:'#348a72',blur:4,showContacts:false,showBio:true,
    sections:[{kind:'person',title:'Менеджер',role:'Продажи',description:'Консультация',phone:'+12025550186',image:asset.id}]};
  const saved=await owner.save(personal.spaceId,input,personal.version);
  await rejected(owner.save(personal.spaceId,input,personal.version),412);
  await owner.transition(personal.spaceId,'publish',saved.version);
  const visible=await visitor.visitor(handle);
  assert.equal(visible.snapshot.content.design.accent,'green');
  assert.equal(visible.snapshot.content.bio,'Публичная версия');
  assert.equal(visible.published.length,1);
  assert.equal(visible.snapshot.content.phone,undefined);
  assert.equal(visible.snapshot.content.studio.avatar,asset.id);
  assert.equal(visible.snapshot.content.studio.sections[0].role,'Продажи');
  const photo=await publicPhoto();
  assert.equal(photo.status,200);
  assert.equal(photo.headers.get('content-type'),'image/jpeg');
  assert.equal(photo.headers.get('cache-control'),'no-store');
  const jpeg=Buffer.from(await photo.arrayBuffer());
  assert.equal(jpeg.subarray(0,2).toString('hex'),'ffd8');
  assert.equal(pathFor(personal,'public'),'/@pilot-one');
  // Cards reference a published snapshot, not credentials or unpublished data.
  await rejected(member.cards(personal.spaceId),404);
  await rejected(member.issueCard(personal.spaceId,'Forbidden'),404);
  const card=await owner.issueCard(personal.spaceId,'Test NFC');
  assert.match(card.id,/^[a-f0-9]{32}$/);
  assert.equal((await owner.cards(personal.spaceId))[0].id,card.id);
  assert.equal((await visitor.resolveCard(card.id)).content.bio,'Публичная версия');
  assert.equal((await fetch(server.origin+'/c/'+card.id)).status,200);
  const business=await owner.create('business',{kind:'business',title:'Автосалон',template:'Corporate'});
  const id=business.spaceId;
  await rejected(member.draft(id),404);
  await owner.grant(id,'pilot-two',{edit:true,publish:false});
  assert.equal((await owner.members(id)).length,1);
  const draft=await member.draft(id);
  await rejected(member.save(id,{...draft.draft,visibility:'unlisted'},draft.version),403);
  const edited=await member.save(id,{...draft.draft,content:{...draft.draft.content,bio:'Подбор авто'}},draft.version);
  await rejected(member.transition(id,'publish',edited.version),403);
  const changed=await owner.save(id,{...edited.draft,visibility:'unlisted'},edited.version);
  await owner.transition(id,'publish',changed.version);
  const direct=await visitor.visitor(handle,'business');
  assert.equal(direct.snapshot.content.title,'Автосалон');
  assert.deepEqual(direct.published.map(item=>item.slug),['personal']);
  await owner.grant(id,'pilot-two');
  await rejected(member.draft(id),404);
  await owner.transition(id,'unpublish',changed.version);
  await rejected(visitor.visitor(handle,'business'),404);
  const current=await owner.draft(id);
  await owner.transition(id,'archive',current.version);
  const archived=(await owner.spaces()).find(row=>row.spaceId===id);
  assert.ok(archived.archived);
  await owner.transition(id,'restore',archived.version);
  const privateDraft=await owner.save(personal.spaceId,{...input,content:{...input.content,bio:'Черновик после перезапуска'}},saved.version);
  await owner.end('logout-all');
  await rejected(owner.session(),401);
  await server.close();
  server=await launch({port:0,dataDir});
  const returning=browser();
  await returning.sign('login',{handle,accessKey:keys.accessKey});
  const reloaded=await returning.draft(personal.spaceId);
  assert.equal(reloaded.version,privateDraft.version);
  assert.equal(reloaded.draft.content.bio,'Черновик после перезапуска');
  assert.equal(reloaded.draft.content.phone,'+12025550186');
  assert.equal(reloaded.draft.content.studio.avatar,asset.id);
  assert.deepEqual(Buffer.from(await (await publicPhoto()).arrayBuffer()),jpeg);
  assert.equal((await visitor.visitor(handle)).snapshot.content.bio,'Публичная версия');
  assert.equal((await visitor.resolveCard(card.id)).content.bio,'Публичная версия');
  await returning.revokeCard(personal.spaceId,card.id);
  await rejected(visitor.resolveCard(card.id),404);
  assert.equal((await returning.cards(personal.spaceId))[0].revoked,true);
  assert.equal((await visitor.visitor(handle)).snapshot.content.bio,'Публичная версия');
  const remainingCard=await returning.issueCard(personal.spaceId,'Second NFC');
  const recovered=browser();
  const next=await recovered.sign('recover',{handle,recoveryKey:keys.recoveryKey});
  assert.ok(next.user.userId===user.userId&&next.keys.accessKey!==keys.accessKey);
  await rejected(returning.session(),401);
  await recovered.end('delete',{handle,accessKey:next.keys.accessKey});
  await rejected(visitor.visitor(handle),404);
  assert.equal((await publicPhoto()).status,404);
  await rejected(visitor.resolveCard(remainingCard.id),404);
  console.log('PASS: local gateway, two accounts, studio upload, hidden contacts, public media, NFC links and revocation, permissions, draft conflict, publication, archive, restart, recovery and deletion');
}finally{
  await server?.close();
  await rm(dataDir,{recursive:true,force:true});
}
