import test from 'node:test';
import assert from 'node:assert/strict';
import {creationOptions,requestOptions,credentialJSON,b64url,from64} from '../src/core/identity.mjs';
import {createClient} from '../src/core/client.mjs';
import {screen} from '../src/ui/account.mjs';
import {strings} from '../src/core/strings.mjs';
test('WebAuthn options and credential conversion preserve exact bytes',()=>{
  const bytes=new Uint8Array([1,22,255,100,0]);
  const encoded=b64url(bytes);assert.deepEqual(from64(encoded),bytes);
  const c=creationOptions({publicKey:{challenge:encoded,user:{id:encoded},excludeCredentials:[{id:encoded,type:'public-key'}]}});
  assert.deepEqual(c.publicKey.challenge,bytes);assert.deepEqual(c.publicKey.user.id,bytes);assert.deepEqual(c.publicKey.excludeCredentials[0].id,bytes);
  const r=requestOptions({publicKey:{challenge:encoded,allowCredentials:[{id:encoded,type:'public-key'}]}});
  assert.deepEqual(r.publicKey.allowCredentials[0].id,bytes);
  const credential={id:encoded,rawId:bytes,type:'public-key',response:{clientDataJSON:bytes,attestationObject:bytes,signature:bytes,authenticatorData:bytes,userHandle:bytes,getTransports:()=>['internal']},getClientExtensionResults:()=>({})};
  assert.equal(credentialJSON(credential,true).response.attestationObject,encoded);
  assert.equal(credentialJSON(credential,false).response.signature,encoded);
  assert.throws(()=>from64('abc!'));
});
test('same identity client uses cookies and CSRF; public capabilities omit credentials',async()=>{
 const requests=[];
 const api=createClient(async (path,options)=>{
   requests.push({path,options});
   return new Response(JSON.stringify({userId:'account-1',handle:'aziz',csrfToken:'csrf-1'}),{status:200,headers:{'Content-Type':'application/json'}});
 });
 await api.identityCapabilities();assert.equal(requests.at(-1).options.credentials,'omit');
 await api.passkeyRegisterStart({purpose:'create',handle:'aziz',title:'Aziz',label:'Test'});
 assert.equal(requests.at(-1).options.credentials,'same-origin');assert.ok(!requests.at(-1).options.headers['X-CSRF-Token']);
 const u=await api.passkeyRegisterFinish({purpose:'create',flowId:'flow',credential:{}});
 assert.equal(u.userId,'account-1');
 await api.passkeyAuthStart({stepUp:true});assert.equal(requests.at(-1).options.headers['X-CSRF-Token'],'csrf-1');
 await api.refreshIdentity();assert.equal(requests.at(-1).options.headers['X-CSRF-Token'],'csrf-1');
});
test('three localized identity pages render real forms and never label disconnected chain as confirmed',()=>{
 for(const lang of ['ru','en','uz']){
  const t=strings(lang),st={lang,mode:'system',page:'identity-entry',identityMode:'create',identityCaps:{origin:'http://localhost:4174',passkey:true,google:false,apple:false,email:false}};
  const entry=screen(st);assert.match(entry,/id="ui-create"/);assert.match(entry,/data-id="google" disabled/);assert.ok(entry.includes(t('uiIntro')));
  st.user={handle:'aziz',userId:'account-1'};st.page='genesis';st.identityProfile={personalSpaceId:'space-1',passkey:true};
  const genesis=screen(st);assert.match(genesis,/#\/app\/spaces\/space-1\/edit/);assert.ok(genesis.includes(t('uiOffline'))&&genesis.includes(t('uiNameLocal')));
  st.page='security';st.identitySecurity={profile:{passkey:true},passkeys:[{label:'<img src=x>',id:'key1',revoked:false,createdAt:1}],events:[],sessions:[],methods:[]};
  const security=screen(st);assert.ok(!security.includes('<img src=x>'));assert.ok(security.includes('&lt;img src=x&gt;'));assert.match(security,/id="ui-passkey-attach"/);assert.match(security,/id="ui-pair-approve"/);
 }
});
