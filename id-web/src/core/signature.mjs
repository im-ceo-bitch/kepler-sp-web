// Detached signature protocol. No document bytes or private CryptoKey cross the API boundary.
import { localOrigin } from './cards.mjs';
import { isHandle } from './preview.mjs';
import { validSlug } from './client.mjs';
export const maxDocumentBytes=52_428_800;
export const receiptId=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
export const verifyId=path=>/^\/verify\/([a-f0-9]{32})$/.exec(path)?.[1]||null;
export const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
export function unhex(value,size){
  if(typeof value!=='string'||value.length!==size*2||!/^[a-f0-9]+$/.test(value))throw Error('Invalid hex');
  return Uint8Array.from(value.match(/../g),b=>parseInt(b,16));
}
const encoder=new TextEncoder();
export function canonical(proof){
  if(!proof||proof.protocol!=='spyder-signature-v1'||!receiptId(proof.receiptId)||!isHandle(proof.handle)||
    !['personal','business'].includes(proof.scope)||!Number.isSafeInteger(proof.bytes)||proof.bytes<1||proof.bytes>maxDocumentBytes||
    !Number.isSafeInteger(proof.createdAt)||proof.createdAt<=0||proof.createdAt>253402300799)throw Error('Invalid proof');
  unhex(proof.digest,32);
  if(unhex(proof.publicKey,65)[0]!==4)throw Error('Invalid key');
  if(proof.scope==='business'){
    if(!validSlug(proof.space)||typeof proof.business!=='string'||!proof.business||Array.from(proof.business).length>120||/[\u0000-\u001f\u007f-\u009f]/.test(proof.business))throw Error('Invalid business');
  }else if(proof.space!==null||proof.business!==null)throw Error('Invalid personal proof');
  return encoder.encode(JSON.stringify([proof.protocol,proof.receiptId,proof.handle,proof.scope,proof.business,proof.space,proof.digest,proof.bytes,proof.createdAt,proof.publicKey]));
}
export async function documentFingerprint(file,crypto=globalThis.crypto){
  if(!file||!Number.isSafeInteger(file.size)||file.size<1||file.size>maxDocumentBytes)throw Error('Invalid file size');
  const digest=hex(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));
  return {digest,bytes:file.size};
}
export async function commitment(proof,signature,crypto=globalThis.crypto){
  const prefix=encoder.encode('spyder-signature-anchor-v1\0'),body=canonical(proof),sig=unhex(signature,64);
  const bytes=new Uint8Array(prefix.length+body.length+sig.length);
  bytes.set(prefix);bytes.set(body,prefix.length);bytes.set(sig,prefix.length+body.length);
  return hex(await crypto.subtle.digest('SHA-256',bytes));
}
export async function verifyReceipt(receipt,expected,crypto=globalThis.crypto){
  if(!receipt||receipt.identity!=='local-account'||receipt.anchor!=='not-anchored'||receipt.proof?.receiptId!==expected||
    !(receipt.revokedAt===null||(Number.isSafeInteger(receipt.revokedAt)&&receipt.revokedAt>=receipt.proof.createdAt)))return false;
  try {
    const p=receipt.proof,body=canonical(p),pub=await crypto.subtle.importKey('raw',unhex(p.publicKey,65),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    return await commitment(p,receipt.signature,crypto)===receipt.commitment &&
      await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,unhex(receipt.signature,64),body);
  }catch{return false;}
}
export function verificationURL(origin,id){
  if(!receiptId(id)||!(localOrigin(origin)||origin==='https://id.spyder.ac'))throw Error('Invalid verification origin');
  return origin+'/verify/'+id;
}
export async function generateKey(crypto=globalThis.crypto){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  return {privateKey:pair.privateKey,publicKey:hex(await crypto.subtle.exportKey('raw',pair.publicKey))};
}
export async function signProof(proof,key,expected,crypto=globalThis.crypto){
  // The user's explicit choice must agree with every security-critical server field.
  if(proof.handle!==expected.handle||proof.digest!==expected.digest||proof.bytes!==expected.bytes||
    proof.publicKey!==key.publicKey||proof.scope!==expected.scope||
    (expected.scope==='business'&&(proof.space!==expected.space||proof.business!==expected.business)))throw Error('Unexpected challenge');
  if(key.privateKey.extractable||key.privateKey.algorithm.name!=='ECDSA'||key.privateKey.algorithm.namedCurve!=='P-256')throw Error('Invalid device key');
  return hex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,canonical(proof)));
}
// Non-extractable device keys survive reloads in an origin-specific IndexedDB.
// Fail closed on unsupported storage; no secret serialization or server-side escrow.
function dbOpen(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('spyder-signature-v1',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('keys');
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Key store blocked'));
  });
}
function readKey(db,account){
  return new Promise((resolve,reject)=>{
    const req=db.transaction('keys','readonly').objectStore('keys').get(account);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
export async function deviceKey(account){
  if(typeof account!=='string'||!account||!globalThis.isSecureContext||!globalThis.crypto?.subtle||!globalThis.indexedDB)throw Error('Secure storage unavailable');
  const db=await dbOpen();
  try{
    const old=await readKey(db,account);
    if(old)return old;
    const value=await generateKey();
    try{
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('keys','readwrite');
        tx.objectStore('keys').add(value,account);
        tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
      });
      return value;
    }catch{
      const existing=await readKey(db,account);
      if(existing)return existing;
      throw Error('Key storage unavailable');
    }
  }finally{db.close();}
}

export async function forgetDeviceKey(account){
  const db=await dbOpen();
  try{
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('keys','readwrite');
      tx.objectStore('keys').delete(account);
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close();}
}
