import { isHandle, templates, designOf } from './preview.mjs';
import { resolveRoute } from './routes.mjs';
import { studioFrom, studioInput, studioError } from './studio.mjs';

export class RequestError extends Error {
  constructor(status, code='unavailable') {
    super(code);
    this.status=status;
  }
}
export function validSlug(slug) {
  return typeof slug==='string' && !slug.startsWith('xn--') &&
    resolveRoute('https://id.spyder.ac/@someone/'+slug)?.params.spaceSlug===slug;
}
export function pathFor(space, visibility=space.publication?.visibility) {
  if(!isHandle(space.handle) || !validSlug(space.slug)) throw new RequestError(422);
  return '/@'+space.handle+(space.isDefault && visibility==='public'?'':'/'+space.slug);
}
export function toCard(s) {
  const c=s.content;
  if(!templates.includes(c.template) || typeof c.title!=='string') throw new RequestError(422);
  return {connected:true, name:c.title, handle:s.handle, slug:s.slug, kind:c.kind||'personal',
    template:c.template, role:c.role||'', bio:c.bio||'', phone:c.phone||'', email:c.email||'',
    path:pathFor(s,s.visibility), spaceId:s.spaceId, publicMedia:!!s.publicMedia, studio:studioFrom(c.studio), ...designOf(c.design||{})};
}
export function toInput(card,visibility) {
  const content={title:card.name.trim(),kind:card.kind,template:card.template,design:designOf(card)};
  for (const field of ['role','bio','phone','email']) {
    const value=card[field]?.trim();
    if (value) content[field]=value;
  }
  const customization=studioInput(card.studio);
  if(customization)content.studio=customization;
  // Hidden information is retained only in the draft; the server redacts the public snapshot.
  return {content,visibility};
}
export function draftError(card) {
  if(!card.name.trim() || Array.from(card.name.trim()).length>120) return 'nameError';
  if(/[\u0000-\u001f\u007f-\u009f]/.test(card.name)) return 'nameError';
  if(Array.from(card.bio.trim()).length>1000 || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(card.bio)) return 'invalidBio';
  if(Array.from(card.role.trim()).length>80 || /[\u0000-\u001f\u007f-\u009f]/.test(card.role)) return 'invalidRole';
  if(card.phone.trim() && !/^\+[1-9][0-9]{6,14}$/.test(card.phone.trim())) return 'invalidPhone';
  const email=card.email.trim();
  if(email && (email.length>254 || !/^[a-z0-9_+.-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email) ||
     email.startsWith('.') || email.includes('..') || email.includes('.@') ||
     email.split('@')[1].split('.').some(label=>label.length>63 || label.startsWith('-') || label.endsWith('-')))) return 'invalidEmail';
  return studioError(card.studio);
}
export function displayState(s) {
  if (s.archived) return 'archived';
  if (!s.publication || s.publication.visibility==='private') return 'private';
  return s.publication.visibility;
}
export function editableDraft(s) {
  const card=toCard(s);
  return {card, visibility:s.visibility, version:s.version, initial:JSON.stringify(toInput(card,s.visibility))};
}
export function changed(draft) {
  return JSON.stringify(toInput(draft.card,draft.visibility))!==draft.initial;
}
export function contactFile(card, url) {
  // No arbitrary URI schemes, line breaks or additional properties in a field.
  const clean=s=>String(s).replace(/\\/g,'\\\\').replace(/\r\n?|\n/g,'\\n').replace(/[;,]/g,'\\$&');
  const title=clean(card.name);
  const lines=['BEGIN:VCARD','VERSION:3.0','FN:'+title,'N:'+title+';;;;'];
  if(card.kind==='business') lines.push('ORG:'+(card.organization?clean(card.organization):title));
  if(card.role) lines.push('TITLE:'+clean(card.role));
  if(card.phone) lines.push('TEL;TYPE=WORK,VOICE:'+clean(card.phone));
  if(card.email) lines.push('EMAIL;TYPE=INTERNET:'+clean(card.email));
  lines.push('URL:'+clean(url),'END:VCARD');
  return lines.join('\r\n')+'\r\n';
}
function signatureToken(id){
  if(!/^[a-f0-9]{32}$/.test(id))throw new RequestError(404);
  return id;
}
export function createClient(transport=globalThis.fetch.bind(globalThis)) {
  let csrf=null;
  const endpoint=id=>{
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new RequestError(422);
    return '/spaces/'+id;
  };
  async function request(path,method='GET',data,expected,anonymous=false) {
    const read=method==='GET', guest=path.startsWith('/public/');
    const headers={Accept:'application/json'};
    if(!read) {
      if(data!==undefined) headers['Content-Type']=data instanceof Blob?'application/octet-stream':'application/json';
      if(!anonymous&&!['/auth/login','/auth/register','/auth/recover'].includes(path)) {
        if (!csrf) throw new RequestError(401);
        headers['X-CSRF-Token']=csrf;
      }
      if (expected!==undefined) headers['If-Match']='"v'+expected+'"';
    }
    const abort=new AbortController();
    const timer=setTimeout(()=>abort.abort(),15000);
    try {
      const res=await transport('/v1'+path,{method,headers,signal:abort.signal,
        body:data===undefined?undefined:data instanceof Blob?data:JSON.stringify(data),
        cache:'no-store', referrerPolicy:'same-origin', mode:'same-origin',redirect:'error',credentials:guest?'omit':'same-origin'});
      if(res.status===204) return null;
      const payload=await res.json().catch(()=>null);
      if(!res.ok || !payload) throw new RequestError(res.ok?502:res.status,payload?.code);
      return payload;
    } catch(e) {
      throw e instanceof RequestError?e:new RequestError(0,'network');
    } finally {clearTimeout(timer);}
  }
  function remember(value) {
    if(!value?.csrfToken || !isHandle(value.handle)) throw new RequestError(502);
    csrf=value.csrfToken;
    const {userId,handle}=value;
    return {userId,handle};
  }
  return {
    async session(){return remember(await request('/session'));},
    async sign(action,data){
      if(!['login','register','recover'].includes(action)) throw new RequestError(422);
      const result=await request('/auth/'+action,'POST',data);
      const user=remember(result);
      return {user,keys:action==='login'?null:{accessKey:result.accessKey,recoveryKey:result.recoveryKey}};
    },
    async end(action,data={}){
      if(!['logout','logout-all','delete'].includes(action)) throw new RequestError(422);
      await request('/auth/'+action,'POST',data);
      csrf=null;
    },
    forget(){csrf=null;},
    spaces:()=>request('/spaces'),
    create:(slug,content)=>request('/spaces','POST',{slug,content}),
    draft:id=>request(endpoint(id)+'/draft'),
    save:(id,input,version)=>request(endpoint(id)+'/draft','PUT',input,version),
    transition:(id,action,expectedVersion)=>{
      if(!['publish','unpublish','archive','restore'].includes(action)) throw new RequestError(422);
      return request(endpoint(id)+'/'+action,'POST',{expectedVersion});
    },
    identityCapabilities:()=>request('/public/identity/capabilities'),
    identityProfile:()=>request('/identity/profile'),
    identitySecurity:()=>request('/identity/security'),
    identityName:name=>request('/public/identity/name/'+encodeURIComponent(name)),
    passkeyRegisterStart:input=>request('/identity/passkey/register/start','POST',input,undefined,input.purpose==='create'),
    async passkeyRegisterFinish(input){return remember(await request('/identity/passkey/register/finish','POST',input,undefined,input.purpose==='create'));},
    passkeyAuthStart:input=>request('/identity/passkey/auth/start','POST',input,undefined,!input.stepUp),
    async passkeyAuthFinish(input){return remember(await request('/identity/passkey/auth/finish','POST',input,undefined,!input.stepUp));},
    providerStart:(provider,input)=>request('/identity/provider/'+provider+'/start','POST',input,undefined,input.purpose==='login'),
    async providerFinish(provider,input){const result=await request('/identity/provider/'+provider+'/finish','POST',input,undefined,input.purpose==='login');return result.csrfToken?{user:remember(result)}:result;},
    async providerCreate(input){return remember(await request('/identity/provider/create','POST',input,undefined,true));},
    async refreshIdentity(){return remember(await request('/identity/session/refresh','POST',{}));},
    revokePasskey:id=>request('/identity/passkeys/'+id,'DELETE'),
    revokeSession:id=>request('/identity/sessions/'+id,'DELETE'),
    unlinkMethod:provider=>request('/identity/methods/'+provider,'DELETE'),
    deleteIdentity:handle=>request('/identity/account/delete','POST',{handle}),
    pairStart:handle=>request('/identity/pair/start','POST',{handle},undefined,true),
    pairApprove:flowId=>request('/identity/pair/approve','POST',{flowId}),
    async pairClaim(input){return remember(await request('/identity/pair/claim','POST',input,undefined,true));},
    keyStart:input=>request('/identity/key/start','POST',input,undefined,input.purpose==='login'),
    keyFinish:input=>request('/identity/key/finish','POST',input,undefined,input.purpose==='login'),
    signatures:()=>request('/signatures'),
    prepareSignature:input=>request('/signatures','POST',input),
    completeSignature:(id,signature)=>request('/signatures/'+signatureToken(id)+'/complete','POST',{signature}),
    revokeSignature:id=>request('/signatures/'+signatureToken(id),'DELETE'),
    verifySignature:id=>request('/public/signatures/'+signatureToken(id)),
    signingRequests:()=>request('/signature/requests'),
    createSigningRequest:input=>request('/signature/requests','POST',input),
    closeSigningRequest:id=>request('/signature/requests/'+signatureToken(id),'DELETE'),
    cards:id=>request(endpoint(id)+'/cards'),
    issueCard:(id,label)=>request(endpoint(id)+'/cards','POST',{label}),
    revokeCard:(id,card)=>{
      if(!/^[0-9a-f]{32}$/.test(card))throw new RequestError(422);
      return request(endpoint(id)+'/cards/'+card,'DELETE');
    },
    resolveCard:id=>{
      if(!/^[0-9a-f]{32}$/.test(id))throw new RequestError(404);
      return request('/public/cards/'+id);
    },
    upload:(id,blob)=>request(endpoint(id)+'/assets','POST',blob),
    members:id=>request(endpoint(id)+'/members'),
    grant:(id,handle,permissions)=>{
      if(!isHandle(handle)) throw new RequestError(422);
      return request(endpoint(id)+'/members/'+handle,permissions?'PUT':'DELETE',permissions);
    },
    publication:(handle,slug)=>{
      if(!isHandle(handle)||!validSlug(slug))throw new RequestError(404);
      return request('/public/'+handle+'?space='+slug);
    },
    async visitor(handle,slug){
      if(!isHandle(handle) || (slug!==undefined && !validSlug(slug))) throw new RequestError(404);
      const path='/public/'+handle;
      const snapshot=await request(path+(slug?'?space='+slug:''));
      const published=await request(path+'/spaces').catch(()=>[]);
      return {snapshot,published};
    }
  };
}
