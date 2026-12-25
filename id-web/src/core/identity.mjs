// WebAuthn binary wire conversion. The relying party verifies every attestation/assertion.
export function b64url(value){
  const bytes=new Uint8Array(value);let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
export function from64(value){
  if(typeof value!=='string'||!/^[a-zA-Z0-9_-]+$/.test(value))throw Error('Invalid credential data');
  return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
}
const descriptors=list=>list?.map(x=>({...x,id:from64(x.id)}));
export function creationOptions(options){
  const p=options.publicKey;
  return {publicKey:{...p,challenge:from64(p.challenge),user:{...p.user,id:from64(p.user.id)},excludeCredentials:descriptors(p.excludeCredentials)}};
}
export function requestOptions(options){
  const p=options.publicKey;
  return {publicKey:{...p,challenge:from64(p.challenge),allowCredentials:descriptors(p.allowCredentials)}};
}
export function credentialJSON(credential,register){
  if(!credential||credential.type!=='public-key')throw Error('Credential unavailable');
  const r=credential.response;
  const response={clientDataJSON:b64url(r.clientDataJSON)};
  if(register){response.attestationObject=b64url(r.attestationObject);if(r.getTransports)response.transports=r.getTransports();}
  else{response.authenticatorData=b64url(r.authenticatorData);response.signature=b64url(r.signature);response.userHandle=r.userHandle?b64url(r.userHandle):null;}
  return {id:credential.id,rawId:b64url(credential.rawId),type:credential.type,response,extensions:credential.getClientExtensionResults?.()||{}};
}
export async function registerPasskey(api,input){
  if(!globalThis.isSecureContext||!globalThis.PublicKeyCredential||!navigator.credentials)throw Error('Passkey unavailable');
  const flow=await api.passkeyRegisterStart(input);
  const cred=await navigator.credentials.create(creationOptions(flow.options));
  return api.passkeyRegisterFinish({purpose:input.purpose,flowId:flow.flowId,credential:credentialJSON(cred,true)});
}
export async function authenticatePasskey(api,input){
  if(!globalThis.isSecureContext||!globalThis.PublicKeyCredential||!navigator.credentials)throw Error('Passkey unavailable');
  const flow=await api.passkeyAuthStart(input);
  const cred=await navigator.credentials.get(requestOptions(flow.options));
  return api.passkeyAuthFinish({stepUp:input.stepUp,flowId:flow.flowId,credential:credentialJSON(cred,false)});
}
export function browserProof(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');}
