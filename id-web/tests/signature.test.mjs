import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, documentFingerprint, generateKey, signProof, verifyReceipt, commitment, verificationURL, verifyId } from '../src/core/signature.mjs';
import { createClient } from '../src/core/client.mjs';
const id='b'.repeat(32);
const file=new Blob(['Document bytes']);
const fingerprint=await documentFingerprint(file);
const key=await generateKey();
const proof={protocol:'spyder-signature-v1',receiptId:id,handle:'aziz',scope:'business',business:'Автосалон «А»',space:'business',...fingerprint,createdAt:1798200000,publicKey:key.publicKey};
const signature=await signProof(proof,key,{...fingerprint,handle:'aziz',scope:'business',space:'business',business:'Автосалон «А»'});
const record={proof,signature,revokedAt:null,identity:'local-account',anchor:'not-anchored',commitment:await commitment(proof,signature)};
test('nonextractable device key and canonical UTF-8 proof',async()=>{
  assert.equal(key.privateKey.extractable,false);
  await assert.rejects(globalThis.crypto.subtle.exportKey('pkcs8',key.privateKey));
  assert.equal(JSON.parse(new TextDecoder().decode(canonical(proof)))[4],'Автосалон «А»');
  assert.equal(signature.length,128);
  assert.ok(await verifyReceipt(record,id));
});
test('every signed field is bound; altered file, signature, commitment or identity cannot verify',async()=>{
  for(const delta of [{handle:'umar'},{business:'Another company'},{scope:'personal',business:null,space:null},{bytes:proof.bytes+1},{createdAt:proof.createdAt+1},{digest:'0'.repeat(64)},{receiptId:'c'.repeat(32)}]){
    assert.equal(await verifyReceipt({...record,proof:{...proof,...delta}},id),false);
  }
  for(const delta of [{signature:'a'.repeat(128)},{commitment:'b'.repeat(64)},{identity:'verified'},{anchor:'mainnet'}]){
    assert.equal(await verifyReceipt({...record,...delta},id),false);
  }
  assert.notEqual((await documentFingerprint(new Blob(['Document byteS']))).digest,fingerprint.digest);
  await assert.rejects(documentFingerprint(new Blob([])));
  await assert.rejects(documentFingerprint({size:52_428_801}));
});
test('signing challenge rejects wrong signer, scope and selected business, never silently signs another file',async()=>{
  for(const delta of [{handle:'umar'},{business:'Other'},{space:'other'},{digest:'1'.repeat(64)},{scope:'personal'}]){
    await assert.rejects(signProof({...proof,...delta},key,{...fingerprint,handle:'aziz',scope:'business',space:'business',business:proof.business}));
  }
});
test('verification route resolves only exact opaque ids and permitted origins',()=>{
  assert.equal(verifyId('/verify/'+id),id);
  assert.equal(verifyId('/verify/not-real'),null);
  assert.equal(verificationURL('https://id.spyder.ac',id),'https://id.spyder.ac/verify/'+id);
  assert.throws(()=>verificationURL('https://other.example',id));
  assert.throws(()=>verificationURL('http://127.0.0.1:99999',id));
});
test('guest signature lookup omits credentials and avoids cache',async()=>{
  let got;
  const api=createClient(async(path,options)=>{got={path,options};return new Response(JSON.stringify(record));});
  await api.verifySignature(id);
  assert.equal(got.path,'/v1/public/signatures/'+id);
  assert.equal(got.options.credentials,'omit');
  assert.equal(got.options.cache,'no-store');
});
