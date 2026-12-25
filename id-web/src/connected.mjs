import { registerPasskey, authenticatePasskey, browserProof } from './core/identity.mjs';
import { createClient, toCard, toInput, pathFor, changed, editableDraft, draftError, contactFile, validSlug, RequestError } from './core/client.mjs';
import { strings } from './core/strings.mjs';
import { initialLanguage, languages } from './core/locale.mjs';
import { isHandle, themes, templates, designOptions } from './core/preview.mjs';
import { resolveRoute } from './core/routes.mjs';
import { screen, canvasHTML, modal, editPath } from './ui/account.mjs';
import { renderArt } from './ui/art.mjs';
import { sectionKinds, blankSection, moveSection, colorToken, preparePhoto, assetToken } from './core/studio.mjs';
import { applyStudioColors } from './ui/studio-render.mjs';
import { publishedCard, scanId, profileURL, ndefURI, formatFor, cardToken, cardThemes, validLabel, paperSizes, socialSizes } from './core/cards.mjs';
import { activeCardSpace, activeLink, cardLinks, cardSettings, cardSnapshot, cardShareURL } from './ui/card-center.mjs';
import { loadCardArt, cardCanvas, drawCard, socialCanvas, canvasBlob, pdfExport, artOptions, qrCanvas, socialVideo, videoType } from './ui/card-art.mjs';

import { documentFingerprint, deviceKey, forgetDeviceKey, signProof, verifyReceipt, verificationURL, verifyId, receiptId } from './core/signature.mjs';
import { hydrateSignature, sealPNG } from './ui/signature.mjs';

const root=document.getElementById('connected');
const api=createClient();
const st={
  identityCaps:null,identityProfile:null,identitySecurity:null,identityMode:'create',identityFlow:null,identityTicket:null,identityPair:null,identityKey:null,
  lang:initialLanguage(navigator.languages),mode:'system',page:'loading',example:'Executive',
  user:null, keys:null, spaces:[], members:[], drafts:new Map(), space:null, filter:'all',cardId:null,
  device:'wide',preview:'site',conflict:false,problem:null,
  cardRecord:null,cardPrefs:{},cardPrepared:null,cardMode:'virtual',cardOrigin:location.origin,
  sigRecords:[],sigRequests:[],sigId:null,sigPublic:null,sigMatch:null,sigCheckedName:'',sigValid:false,sigRequest:null,
  nfcAvailable:location.protocol==='https:'&&typeof window.NDEFReader==='function',videoAvailable:!!videoType()
};
const t=k=>strings(st.lang)(k);
let stamp=0,loaded=0,noticeTimer,busy=false,queued=false,previewFrame,cardDraw=0,cardAbort=null;
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('spyder.id.session'):null;
function pref(key,list,input) {
  try {
    if(input && list.includes(input)) localStorage.setItem('spyder.id.'+key,input);
    else input=localStorage.getItem('spyder.id.'+key);
  } catch { /* Browser preferences are optional. */ }
  if(list.includes(input)) st[key]=input;
}
pref('lang',languages); pref('mode',themes);
function toast(key) {
  const node=document.getElementById('toast');
  node.textContent=t(key);
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>{node.textContent='';},3400);
}
function showError(key,scope) {
  const node=(scope||root).querySelector('.feedback');
  if(!node) return toast(key);
  node.textContent=t(key);
  node.focus({preventScroll:true});
  node.scrollIntoView({block:'nearest'});
}
function draw(navigate=false,focus='') {
  cancelAnimationFrame(previewFrame);
  document.documentElement.lang=st.lang;
  document.documentElement.dataset.theme=st.mode;
  root.innerHTML=screen(st);
  renderArt(root);applyStudioColors(root);
  void hydrateCards(++cardDraw);hydrateSignature(root,location.origin);
  const h=root.querySelector('h1');
  document.title=(h?.textContent||'Spaces')+' · Spyder ID';
  if(navigate) {
    window.scrollTo(0,0);
    if(h){h.tabIndex=-1;h.focus({preventScroll:true});}
  }
  if(focus) root.querySelector(focus)?.focus({preventScroll:true});
}
function go(hash) {
  if(location.hash===hash) return route();
  location.hash=hash;
}
function clearPrivate() {
  ++stamp;
  api.forget();
  st.identityProfile=null;st.identitySecurity=null;st.identityFlow=null;st.identityTicket=null;st.identityPair=null;st.identityKey=null;
  st.spaces=[];st.drafts.clear();st.user=null;st.keys=null;st.space=null;
  st.sigRecords=[];st.sigRequests=[];st.sigId=null;st.sigRequest=null;st.sigPublic=null;st.sigMatch=null;st.sigValid=false;
  st.members=[];st.cardId=null;st.cardRecord=null;st.cardPrefs={};st.cardPrepared=null;cardAbort?.abort();loaded=0;st.filter='all';
}
function signOut(expired=false) {
  clearPrivate();
  st.page='identity-entry';st.identityMode='login';
  history.replaceState(null,'','/#/sign-in');
  draw(true);
  if(expired) showError('expired');
}
function codeFor(error) {
  if(error.message==='step_up_required')return st.identityCaps?.commercial?'uiCommercialStepup':'uiStepupRequired';
  if(error.message==='approval_pending')return 'uiPending';
  if(error.message==='provider_unavailable')return 'uiProviderError';
  if(!error.status&&error.name!=='RequestError')return 'uiPasskeyError';
  return ({401:'credentials',403:'denied',404:'unavailable',409:'taken',412:'conflictText',
    422:'invalid',429:'limited'})[error.status]||'networkError';
}
function pending() {return !!st.keys || Array.from(st.drafts.values()).some(changed);}
function applySpaces(spaces) {
  for(const [id,draft] of st.drafts) {
    const s=spaces.find(x=>x.spaceId===id);
    if(!s || s.archived || !changed(draft)) st.drafts.delete(id);
  }
  st.spaces=spaces;
  loaded=Date.now();
}
async function refresh() {
  const user=st.user;
  const list=await api.spaces();
  if(user!==st.user) throw new RequestError(401);
  applySpaces(list);
}
async function route(force=false) {
  if(busy){queued=true;return;}
  if(st.keys){draw(true);return;}
  const seq=++stamp;
  if(location.pathname==='/auth/callback'){await oauthCallback();return;}
  const verification=verifyId(location.pathname);
  if(verification||location.pathname.startsWith('/verify/')){
    st.sigId=verification;st.sigMatch=null;st.sigCheckedName='';st.sigPublic=null;st.sigValid=false;st.page='verify';draw(true);
    try {
      if(!verification)return;
      const r=await api.verifySignature(verification),valid=await verifyReceipt(r,verification);
      if(stamp!==seq)return;
      st.sigPublic=r;st.sigValid=valid;
    }catch{if(stamp!==seq)return;}
    draw(true);return;
  }
  const physical=scanId(location.pathname);
  const visitor=location.pathname.startsWith('/@')||!!physical;
  const path=visitor?location.pathname:location.hash.slice(1)||location.pathname;
  const found=resolveRoute('https://id.spyder.ac'+path);
  try {
    if(visitor) {
      let result,spaceSlug;
      if(physical){
        const snapshot=await api.resolveCard(physical);
        result={snapshot,published:[]};spaceSlug=snapshot.space;
      }else{
        if(found?.key!=='profile') throw new RequestError(404);
        spaceSlug=found.params.spaceSlug;
        result=await api.visitor(found.params.handle,spaceSlug);
      }
      if(stamp!==seq) return;
      st.visitor=result;
      st.publicCard=toCard({...result.snapshot,slug:result.snapshot.space,isDefault:!spaceSlug,visibility:'public',publicMedia:true});
      if(physical)st.publicCard.path='/@'+st.publicCard.handle+'/'+st.publicCard.slug;
      st.page='visitor'; draw(true);return;
    }
    if(!st.user) {
      try {
        const user=await api.session();
        if(stamp!==seq) return;
        st.user=user;
      } catch(error) {
        if(stamp!==seq) return;
        if(error.status!==401) throw error;
        st.identityCaps=await api.identityCapabilities();
        if(stamp!==seq)return;
        const local=/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(st.identityCaps.origin||'');
        if(!st.identityCaps.commercial&&(path==='/recover'||path==='/legacy/login'||(local&&path==='/legacy/register'))){
          st.page=path==='/recover'?'recover':path==='/legacy/register'?'register':'login';
        }else{
          if(st.page!=='identity-entry'){st.identityMode=['/sign-in','/login'].includes(path)?'login':'create';}
          st.page='identity-entry';
        }
        draw(true);return;
      }
    }
    const page=found?.key;
    const next=path==='/start'?'genesis':path==='/app/settings/security'?'security':['dashboard','spaces','studio','cards','print','share','business','people','settings','signature','document','requests'].includes(page)?page:'dashboard';
    if(force||!loaded||Date.now()-loaded>30000||next==='people'||next==='studio'||isCardPage(next)||isSignaturePage(next)) {
      const list=await api.spaces();
      if(stamp!==seq) return;
      applySpaces(list);
    }
    if(next==='people'||next==='studio') {
      const id=found.params.spaceId||found.params.orgId;
      const s=st.spaces.find(x=>x.spaceId===id);
      if(!s||s.archived) throw new RequestError(404);
      if(next==='people'){
        if(!s.owner) throw new RequestError(404);
        const members=await api.members(id);
        if(stamp!==seq) return;
        st.members=members;
      } else {
        const draft=st.drafts.get(id)||editableDraft(s);
        st.conflict=draft.version!==s.version;
        st.drafts.set(id,draft);
        st.preview='site';
      }
      st.space=s;
    }
    if(isCardPage(next)){
      st.cardMode=next==='cards'&&path.split('?')[1]==='mode=nfc'?'physical':'virtual';
      const s=activeCardSpace(st);
      if(s){
        if(st.cardId!==s.spaceId){st.cardId=s.spaceId;st.cardPrefs={};}
        await loadCardRecord(s,seq);
        if(stamp!==seq)return;
      }else st.cardRecord=null;
      st.cardPrepared=null;
    }
    if(isSignaturePage(next)){
      const [records,requests]=await Promise.all([api.signatures(),api.signingRequests()]);
      if(stamp!==seq)return;
      st.sigRecords=records;st.sigRequests=requests;st.sigId=next==='document'?found.params.documentId:null;
      st.sigRequest=null;
    }
    if(next==='security'||next==='genesis'){
      const [caps,identity]=await Promise.all([api.identityCapabilities(),next==='security'?api.identitySecurity():api.identityProfile()]);
      if(stamp!==seq)return;st.identityCaps=caps;
      if(next==='security'){st.identitySecurity=identity;st.identityProfile=identity.profile;}else st.identityProfile=identity;
    }
    if(next!==st.page) st.filter='all';
    st.page=next;
    draw(true);
  } catch(e) {
    if(seq!==stamp) return;
    if(e.status===401) return signOut(true);
    st.page='error';st.problem=codeFor(e);draw(true);
  }
}
function dialog(action,id='') {
  const node=document.createElement('dialog');
  node.className='design-dialog account-dialog';
  if(action==='card') node.setAttribute('aria-label',t('card'));
  else node.setAttribute('aria-labelledby','confirm-title');
  node.innerHTML=modal(action,st,id);
  node.addEventListener('close',()=>node.remove(),{once:true});
  node.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  root.append(node);
  renderArt(node);applyStudioColors(node);
  node.showModal();
  if(action==='card')qrCanvas(profileURL(location.origin,st.publicCard),node.querySelector('#public-qr'));
}
function download(name,data,type) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
async function copy(value,target) {
  try {await navigator.clipboard.writeText(value);toast('copied');}
  catch {
    const node=target||document.createElement('input');
    if(!target) {
      node.type='text';node.value=value;node.readOnly=true;
      node.className='manual-copy';
      root.querySelector('.manual-copy')?.remove();
      root.querySelector('main').append(node);
      node.focus();node.select();
    } else {
      const range=document.createRange();range.selectNodeContents(node);
      const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
    }
    toast('copyManually');
  }
}
function updatePreview() {
  cancelAnimationFrame(previewFrame);
  previewFrame=requestAnimationFrame(()=>{
    const live=root.querySelector('#live-preview');
    if(!live) return;
    const d=st.drafts.get(st.space.spaceId);
    const prior=live.querySelector('canvas');
    const fragment=document.createElement('template');
    fragment.innerHTML=canvasHTML(st,t,d);
    const next=fragment.content.querySelector('canvas');
    if(prior && next && prior.dataset.art===next.dataset.art) next.replaceWith(prior);
    const oldImages=[...live.querySelectorAll('img')];
    for(const img of fragment.content.querySelectorAll('img')) {
      const previous=oldImages.find(x=>x.getAttribute('src')===img.getAttribute('src')&&x.className===img.className&&x.alt===img.alt);
      if(previous){img.replaceWith(previous);oldImages.splice(oldImages.indexOf(previous),1);}
    }
    live.replaceChildren(fragment.content);
    applyStudioColors(live);
    if(!prior || !next || prior.dataset.art!==next.dataset.art) renderArt(live);
    root.querySelector('#draft-status').textContent=t(changed(d)?'edited':'saved');
  });
}
function flip(button) {
  const back=button.getAttribute('aria-pressed')==='false';
  button.classList.add('has-flipped');button.setAttribute('aria-pressed',String(back));
  button.querySelector('.face').hidden=back;
  button.querySelector('.reverse').hidden=!back;
  button.querySelector('#card-details').textContent=button.querySelector(back?'.reverse':'.identity').textContent.trim();
}
function dirtyAction(action,id) {
  const d=st.drafts.get(id);
  if(d && changed(d) && ['publish','unpublish','archive'].includes(action)) {
    if(st.page==='studio') showError('saveFirst');
    else toast('saveFirst');
    return true;
  }
  return false;
}
root.addEventListener('click',event=>{
  if(busy){event.preventDefault();return;}
  const b=event.target.closest('button');
  if(!b || b.type==='submit'||b.matches(':disabled')) return;
  const {act,id,filter,device,style,pref:option,value,mode,preview,visibility}=b.dataset;
  if(b.dataset.idAction)return void identityAction(b);
  if(b.dataset.cardAction)return void handleCardAction(b);
  if(b.dataset.sigAction)return void signatureAction(b);
  if(b.dataset.action==='flip') return flip(b);
  if(act==='cancel') return b.closest('dialog').close();
  if(b.dataset.studioAct&&st.page==='studio')return studioAction(b);
  if(act==='retry'||act==='refresh') return route(true);
  if(act==='next'||act==='prev') {
    st.example=templates[(templates.indexOf(st.example)+(act==='prev'?-1:1)+templates.length)%templates.length];
    const art=document.createElement('template');
    art.innerHTML=screen(st);
    const sample=art.content.querySelector('.entrance-art');
    root.querySelector('.entrance-art').replaceWith(sample);renderArt(sample);
    root.querySelector('[data-act="'+act+'"]').focus({preventScroll:true});
    return;
  }
  if(act==='accessKey'||act==='recoveryKey') return copy(st.keys[act],b.closest('.secret-row').querySelector('code'));
  if(act==='copy-link') return copy(location.origin+(id?pathFor(st.spaces.find(s=>s.spaceId===id)):st.publicCard.path));
  if(act==='vcard') return download(st.publicCard.handle+'.vcf',contactFile(st.publicCard,location.origin+st.publicCard.path),'text/vcard;charset=utf-8');
  if(act==='export') return download('spyder-spaces.json',JSON.stringify(st.spaces.filter(s=>s.owner),null,2),'application/json');
  if(b.dataset.card && st.page==='visitor') return dialog('card');
  if(act==='change'){
    const member=st.members.find(m=>m.handle===id);
    const f=root.querySelector('#grant');
    f.elements.handle.value=id;
    for(const k of ['edit','publish']) f.elements[k].checked=member.permissions.includes(k);
    f.elements.handle.focus();return;
  }
  if(act && act.startsWith('jump-')) {
    const el=root.querySelector(({'jump-editor':'#editor','jump-preview':'.studio-canvas','jump-save':'.audience'})[act]);
    el.tabIndex=-1;el.focus({preventScroll:true});
    el.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;
  }
  if(['create','archive','restore','delete','logout-all','logout','revoke','publish','unpublish','reload'].includes(act)){
    if(dirtyAction(act,id)) return;
    if(act==='publish' && st.conflict) return showError('conflictText');
    return dialog(act,id);
  }
  if(filter){st.filter=filter;draw(false,'[data-filter="'+filter+'"]');return;}
  if(mode){pref('mode',themes,mode);draw(false,'[data-mode="'+mode+'"]');return;}
  if(st.page!=='studio')return;
  const d=st.drafts.get(st.space.spaceId);
  let focus;
  if(device) {st.device=device;focus='[data-device="'+device+'"]';}
  if(preview) {st.preview=preview;focus='[data-preview="'+preview+'"]';}
  if(style && templates.includes(style)) {d.card.template=style;focus='[data-style="'+style+'"]';}
  if(option && designOptions[option]?.includes(value)) {
    d.card[option]=value;
    if(option==='accent')d.card.studio.accentColor=null;focus='[data-pref="'+option+'"][data-value="'+value+'"]';
  }
  if(visibility) {
    d.visibility=visibility;d.card.path=pathFor(st.space,visibility);
    focus='[data-visibility="'+visibility+'"]';
  }
  if(focus) {
    const before=b.getBoundingClientRect().top;
    draw(false,focus);
    const after=root.querySelector(focus)?.getBoundingClientRect().top;
    if(Number.isFinite(after)) window.scrollBy({top:after-before,behavior:'instant'});
  }
});
function isSignaturePage(page){return ['signature','document','requests'].includes(page);}
async function signatureAction(b){
  const action=b.dataset.sigAction,id=b.dataset.id;
  if(action==='retry')return route(true);
  if(action==='accept'){st.sigRequest=id;draw();return;}
  if(action==='close-request'){
    if(!window.confirm(t('sigCloseConfirm')))return;
    busy=true;
    try{await api.closeSigningRequest(id);st.sigRequests=await api.signingRequests();st.sigRequest=null;draw();}
    catch(e){showError(codeFor(e));}
    finally{busy=false;if(queued){queued=false;route(true);}}
    return;
  }
  const record=st.sigRecords.find(r=>r.proof.receiptId===id);
  if(!record)return;
  if(action==='copy')return copy(verificationURL(location.origin,id));
  busy=true;
  try{
    const r=await api.verifySignature(id);
    if(!await verifyReceipt(r,id))throw Error('Invalid proof');
    if(action==='download'){
      download('spyder-signature-'+id+'.json',JSON.stringify({...r,verificationURL:verificationURL(location.origin,id)},null,2),'application/json');
    }else if(action==='stamp'&&!r.revokedAt){
      const png=await sealPNG(r,location.origin);
      download('spyder-seal-'+id+'.png',png,'image/png');
    }else throw Error('Unavailable');
  }catch(e){showError('sigError');}
  finally{busy=false;if(queued){queued=false;route(true);}}
}
async function submitSignature(f,values){
  const fingerprint=await documentFingerprint(values.file);
  if(f.id==='sig-verify'){
    // A success always needs the currently returned registry proof and the exact original.
    st.sigMatch=null;st.sigValid=false;st.sigCheckedName='';
    try{
      const seq=stamp;
      const r=await api.verifySignature(st.sigId),valid=await verifyReceipt(r,st.sigId);
      if(seq!==stamp||!navigator.onLine)return;
      st.sigPublic=r;st.sigValid=valid;
      st.sigMatch=valid&&!r.revokedAt?fingerprint.digest===r.proof.digest&&fingerprint.bytes===r.proof.bytes:null;
      st.sigCheckedName=values.file.name;
    }catch{st.sigPublic=null;}
    draw();return;
  }
  if(f.id==='sig-request'){
    await api.createSigningRequest({recipient:values.recipient.trim().replace(/^@/,'').toLowerCase(),label:values.label.trim(),...fingerprint});
    st.sigRequests=await api.signingRequests();draw();return;
  }
  if(!values.consent)throw Error('No consent');
  const requested=f.dataset.request||null;
  if(requested){
    const request=st.sigRequests.find(x=>x.id===requested&&x.recipient===st.user.handle&&x.state==='pending');
    if(!request||request.digest!==fingerprint.digest||request.bytes!==fingerprint.bytes)return showError('sigWrongFile',f);
  }
  const space=st.spaces.find(s=>s.owner&&s.spaceId===values.scope);
  if(values.scope&&!space)throw Error('Invalid scope');
  const key=await deviceKey(st.user.userId);
  const proof=await api.prepareSignature({label:values.label.trim(),...fingerprint,spaceId:space?.spaceId||null,requestId:requested,publicKey:key.publicKey});
  const signature=await signProof(proof,key,{...fingerprint,handle:st.user.handle,scope:space?'business':'personal',space:space?.slug,business:space?.title});
  const r=await api.completeSignature(proof.receiptId,signature);
  if(!await verifyReceipt(r,proof.receiptId)||r.revokedAt)throw Error('Invalid receipt');
  st.sigRecords=await api.signatures();st.sigRequests=await api.signingRequests();st.sigId=proof.receiptId;st.sigRequest=null;
  go('#/app/signature/documents/'+proof.receiptId);
}
function isCardPage(page){return ['cards','print','share'].includes(page);}
function cardMode(){return st.page==='print'?'print':st.page==='share'?'share':st.cardMode;}
async function loadCardRecord(s,seq){
  const snapshotPromise=s.publication&&['public','unlisted'].includes(s.publication.visibility)?
    api.publication(s.handle,s.slug).catch(e=>{if(e.status===404)return null;throw e;}):Promise.resolve(null);
  const [snapshot,links]=await Promise.all([snapshotPromise,s.owner?api.cards(s.spaceId):[]]);
  if(stamp!==seq)return;
  st.cardRecord={spaceId:s.spaceId,card:snapshot?publishedCard(snapshot):null,links};
  if(st.cardPrefs.target!=='direct'&&!links.some(k=>k.id===st.cardPrefs.target&&!k.revoked))st.cardPrefs.target='direct';
  const person=st.cardPrefs.person;
  if(person&&person!=='site'&&st.cardRecord.card?.studio.sections[Number(person)]?.kind!=='person')st.cardPrefs.person='site';
}
async function hydrateCards(generation){
  if(!isCardPage(st.page))return;
  const s=activeCardSpace(st);if(!s)return;
  const record=cardSnapshot(st,s),card=record||toCard(s),mode=cardMode(),p=cardSettings(st);
  const url=cardShareURL(st,s,location.origin,mode);
  const options=artOptions(url,t,{side:p.side,contacts:p.contacts,physical:mode==='physical'||(mode==='print'&&p.target!=='direct')});
  try {
    const art=await loadCardArt(card,p.style,p.person);
    if(generation!==cardDraw)return;
    const single=root.querySelector('#card-preview'),front=root.querySelector('#card-front'),back=root.querySelector('#card-back'),social=root.querySelector('#social-preview'),qr=root.querySelector('#card-qr');
    if(single)drawCard(single,art,options);
    if(front&&back){
      const f=formatFor(p.paper);
      for(const [node,side] of [[front,'front'],[back,'back']]){node.width=f.width;node.height=f.height;drawCard(node,art,{...options,side});}
    }
    if(social){const image=socialCanvas(art,options,p.social);social.width=image.width;social.height=image.height;social.getContext('2d').drawImage(image,0,0);}
    if(qr&&url)qrCanvas(url,qr);
    const status=root.querySelector('.card-art-status');if(status)status.textContent='';
  }catch{if(generation===cardDraw){const status=root.querySelector('.card-art-status');if(status)status.textContent=t('cardExportError');}}
}
function shareURL(url,name){
  if(navigator.share){navigator.share({url,title:name}).catch(e=>{if(e.name!=='AbortError')void copy(url);});}
  else return copy(url);
}
function saveBlob(name,blob){return download(name,blob,blob.type);}
function cardFilename(s,kind,ext){return (location.protocol==='http:'?'spyder-local-test-':'spyder-')+s.handle+'-'+s.slug+'-'+kind+'.'+ext;}
function preparedFile(name,blob){
  const file=new File([blob],name,{type:blob.type});
  let shareable=false;
  try{shareable=!!navigator.canShare?.({files:[file]});}catch{}
  st.cardPrepared={name,blob,file,shareable};
}
async function freshCard(s,mode){
  // Fail closed if a publication or selected link changed while this screen was open.
  const before=cardSnapshot(st,s),prevURL=cardShareURL(st,s,location.origin,mode);
  if(!before||!prevURL)throw new RequestError(404);
  await loadCardRecord(s,stamp);
  const fresh=cardSnapshot(st,s),url=cardShareURL(st,s,location.origin,mode);
  if(!fresh||!url||url!==prevURL||JSON.stringify(fresh)!==JSON.stringify(before)){
    st.cardPrepared=null;draw();throw new RequestError(409);
  }
  return {card:fresh,url};
}
async function handleCardAction(button){
  const act=button.dataset.cardAction,id=button.dataset.cardKey;
  if(act==='visitor-share'||act==='visitor-qr'){
    const url=profileURL(location.origin,st.publicCard);
    if(act==='visitor-share')return shareURL(url,st.publicCard.name);
    try{return saveBlob(location.protocol==='http:'?'spyder-local-test-qr.png':'spyder-qr.png',await canvasBlob(qrCanvas(url)));}catch{return toast('cardExportError');}
  }
  if(!isCardPage(st.page))return;
  const s=activeCardSpace(st),mode=cardMode();if(!s)return;
  if(act==='side'&&['front','back'].includes(id)){st.cardPrefs.side=id;st.cardPrepared=null;return draw(false,'[data-card-action="side"][data-card-key="'+id+'"]');}
  if(act==='select-link'&&cardLinks(st,s).some(k=>k.id===id&&!k.revoked)){
    st.cardPrefs.target=id;st.cardPrefs.side='back';st.cardPrepared=null;return draw();
  }
  if(act==='confirm-revoke'&&cardLinks(st,s).some(k=>k.id===id&&!k.revoked))return dialog('revoke-card',id);
  if(act==='download-ready'&&st.cardPrepared)return saveBlob(st.cardPrepared.name,st.cardPrepared.blob);
  if(act==='share-ready'&&st.cardPrepared?.shareable){
    const item=st.cardPrepared;
    return navigator.share({files:[item.file],title:item.name}).catch(e=>{if(e.name!=='AbortError')saveBlob(item.name,item.blob);});
  }
  const url=cardShareURL(st,s,location.origin,mode);
  if(!url)return toast('cardPublishFirst');
  // These interactions need the original user gesture. A scan still checks revocation on the server.
  if(act==='copy')return copy(url,button.closest('.card-address')?.querySelector('code'));
  if(act==='share-url')return shareURL(url,cardSnapshot(st,s).name);
  if(act==='write'){
    if(!st.nfcAvailable||mode!=='physical'||!activeLink(st,s))return toast('cardNFCUnsupported');
    // Only available on the future HTTPS deployment. No overwrite or permanent tag lock.
    busy=true;const controller=new AbortController();cardAbort=controller;
    button.disabled=true;toast('cardNFCWait');const timer=setTimeout(()=>controller.abort(),25000);
    try {await new window.NDEFReader().write({records:[{recordType:'url',data:url}]},{overwrite:false,signal:controller.signal});toast('cardNFCWritten');}
    catch{toast('cardNFCFailed');}finally{clearTimeout(timer);cardAbort=null;button.disabled=false;busy=false;if(queued){queued=false;route(true);}}
    return;
  }
  if(!['pdf','front-png','back-png','virtual-png','social-png','video','vcf','qr','ndef'].includes(act))return;
  busy=true;button.disabled=true;const seq=++stamp;toast('cardExporting');st.cardPrepared=null;
  root.querySelectorAll('.card-ready').forEach(node=>node.remove());
  const controller=new AbortController();cardAbort=controller;
  try{
    const {card,url:freshURL}=await freshCard(s,mode);
    if(seq!==stamp)return;
    const p=cardSettings(st);
    const opts=artOptions(freshURL,t,{contacts:p.contacts,physical:mode==='physical'||(mode==='print'&&p.target!=='direct'),side:p.side});
    let blob,ext='png',kind=act;
    if(act==='qr')blob=await canvasBlob(qrCanvas(freshURL));
    else if(act==='ndef'){blob=new Blob([ndefURI(freshURL)],{type:'application/octet-stream'});ext='ndef';}
    else {
      const art=await loadCardArt(card,p.style,p.person);
      if(seq!==stamp)return;
      if(act==='vcf'){
        blob=new Blob([contactFile({name:art.name,kind:card.kind,role:art.role,organization:art.organization,phone:p.contacts?art.phone:'',email:p.contacts?art.email:''},freshURL)],{type:'text/vcard;charset=utf-8'});ext='vcf';
      }else if(act==='pdf'){blob=await pdfExport(art,opts,p.paper);ext='pdf';}
      else if(act==='video'){blob=await socialVideo(art,opts,p.social,controller.signal);ext=blob.type.includes('mp4')?'mp4':'webm';}
      else if(act==='social-png')blob=await canvasBlob(socialCanvas(art,opts,p.social));
      else {
        const format=act==='virtual-png'?undefined:formatFor(p.paper);
        blob=await canvasBlob(cardCanvas(art,{...opts,side:act==='back-png'?'back':act==='front-png'?'front':p.side},format));
      }
    }
    if(seq!==stamp)return;
    preparedFile(cardFilename(s,kind,ext),blob);
    draw();toast('cardReady');
    // Also leave an explicit download action for browsers that require a fresh gesture.
    if(act!=='video')saveBlob(st.cardPrepared.name,blob);
  }catch(e){
    if(seq===stamp){
      if(e.status===401)return signOut(true);
      draw();toast(e.status===409?'cardPending':e.status===404?'cardPublishFirst':act==='video'?'cardVideoFailed':'cardExportError');
    }
  }finally{
    button.disabled=false;cardAbort=null;busy=false;
    if(queued){queued=false;route(true);}
  }
}
async function submitCard(f,values){
  const s=activeCardSpace(st);if(!s?.owner)throw new RequestError(404);
  if(f.id==='card-issue'){
    if(!validLabel(values.label))return showError('invalid',f);
    const item=await api.issueCard(s.spaceId,values.label.trim());
    if(!cardToken(item.id))throw new RequestError(502);
    st.cardPrefs.target=item.id;st.cardPrefs.side='back';
    await loadCardRecord(s,stamp);st.cardPrepared=null;draw();toast('cardIssued');
  }else{
    const id=f.dataset.cardKey;if(!cardLinks(st,s).some(k=>k.id===id&&!k.revoked))throw new RequestError(404);
    await api.revokeCard(s.spaceId,id);st.cardPrepared=null;
    if(st.cardPrefs.target===id)st.cardPrefs.target='direct';
    await loadCardRecord(s,stamp);draw();toast('cardRevokedToast');
  }
}
function currentEditor(){
  if(st.page!=='studio'||!st.space?.permissions.includes('edit'))return null;
  return st.drafts.get(st.space.spaceId)?.card;
}
function studioAction(button){
  const c=currentEditor();
  if(!c)return;
  const s=c.studio,{studioAct:act,studioId:id}=button.dataset;
  const i=Number(id),before=button.getBoundingClientRect().top;
  let focus='[data-studio-act="add-section"]';
  if(act==='add-section'){
    const kind=root.querySelector('#new-section-kind').value;
    if(s.sections.length>=16||!sectionKinds.includes(kind))return;
    s.sections.push(blankSection(kind));
    focus='[data-section-index="'+(s.sections.length-1)+'"][data-section-field="title"]';
  } else if(act==='remove-section'){
    if(!Number.isInteger(i)||!s.sections[i])return;
    s.sections.splice(i,1);
  } else if(act==='up'||act==='down'){
    const to=i+(act==='up'?-1:1);
    if(!moveSection(s.sections,i,to))return;
    focus='[data-section-index="'+to+'"][data-section-field="title"]';
  } else if(act==='reset-color'&&['primaryColor','accentColor'].includes(id)){
    s[id]=null;focus='[data-studio-field="'+id+'"]';
  } else if(act==='clear-photo'){
    if(['avatar','coverImage','backgroundImage'].includes(id))s[id]=null;
    else if(/^section-\d+$/.test(id)&&s.sections[+id.slice(8)])s.sections[+id.slice(8)].image=null;
    else return;
    focus='[data-photo-target="'+id+'"]';
  } else return;
  const selected=root.querySelector('#new-section-kind')?.value;
  draw(false,focus);
  if(selected&&root.querySelector('#new-section-kind'))root.querySelector('#new-section-kind').value=selected;
  const node=root.querySelector(focus);
  if(act==='add-section')node?.scrollIntoView({block:'center'});
  else if(node)window.scrollBy({top:node.getBoundingClientRect().top-before,behavior:'instant'});
}
async function uploadPhoto(input){
  const c=currentEditor(),file=input.files?.[0];
  if(!c||!file||busy)return;
  const {photoTarget:target}=input.dataset,space=st.space,seq=++stamp,editor=root.querySelector('#editor');
  const section=/^section-\d+$/.test(target)?c.studio.sections[+target.slice(8)]:null;
  if(!section&&!['avatar','coverImage','backgroundImage'].includes(target))return;
  busy=true;editor.inert=true;editor.setAttribute('aria-busy','true');toast('imageUploading');
  try{
    const photo=await preparePhoto(file);
    const res=await api.upload(space.spaceId,photo);
    if(seq!==stamp||!assetToken(res.id))return;
    if(section)section.image=res.id;
    else {c.studio[target]=res.id;if(target==='coverImage'&&c.cover==='none')c.cover='art';}
    const before=input.getBoundingClientRect().top;
    draw(false);
    const next=root.querySelector('[data-photo-target="'+target+'"]');
    if(next)window.scrollBy({top:next.getBoundingClientRect().top-before,behavior:'instant'});
    toast('imageReady');
  } catch(e){
    if(seq!==stamp)return;
    if(e.status===401)return signOut(true);
    editor.inert=false;
    showError(e.message==='imageInvalid'||e.status===422||e.status===413?'imageInvalid':codeFor(e),editor);
  } finally {
    input.value='';editor.inert=false;editor.removeAttribute('aria-busy');busy=false;
    if(queued){queued=false;route(true);}
  }
}
root.addEventListener('input',event=>{
  const el=event.target;
  const f=el.form;
  if(!f) return;
  const error=f.querySelector('.feedback');
  if(error) error.textContent='';
  if(f.id==='editor'&&currentEditor()&&el.dataset.sectionField){
    const section=currentEditor().studio.sections[Number(el.dataset.sectionIndex)],key=el.dataset.sectionField;
    if(section&&['title','description','role','phone','email','url'].includes(key)){section[key]=el.value;updatePreview();}
  }
  if(f.id==='editor'&&currentEditor()&&el.dataset.studioField){
    const studio=currentEditor().studio,key=el.dataset.studioField;
    if(['showBio','showContacts'].includes(key))studio[key]=el.checked;
    else if(key==='blur'){studio.blur=Number(el.value);root.querySelector('#blur-value').value=el.value+' px';}
    else if(['primaryColor','accentColor'].includes(key)&&colorToken(el.value)){
      studio[key]=el.value;root.querySelector('[data-color-label="'+key+'"]').textContent=el.value;
      root.querySelector('[data-studio-act="reset-color"][data-studio-id="'+key+'"]').disabled=false;
    }
    updatePreview();
  }
  if(f.id==='editor' && currentEditor() && ['name','role','bio','email','phone'].includes(el.name)){
    st.drafts.get(st.space.spaceId).card[el.name]=el.value;
    updatePreview();
  }
  if(f.id==='confirm' && el.name==='slug'){
    root.querySelector('#proposed').textContent='/@'+st.user.handle+'/'+(el.value.trim().toLowerCase()||'…');
  }
});
root.addEventListener('change',event=>{
  const {id,value}=event.target;
  if(busy)return;
  if(st.page==='verify'&&event.target.form?.id==='sig-verify'&&event.target.name==='file'){
    st.sigMatch=null;st.sigCheckedName='';
    const node=root.querySelector('.sig-result');
    if(node){node.dataset.state='unchecked';node.querySelector('h2').textContent=t('sigUnchecked');node.querySelector('p').textContent=t('sigUncheckedHint');node.querySelector('small')?.remove();}
  }
  if(event.target.dataset.photoTarget){void uploadPhoto(event.target);return;}
  if(id==='card-picker'&&isCardPage(st.page)){
    st.cardId=value;st.cardPrefs={};st.cardPrepared=null;return void route(true);
  }else if(isCardPage(st.page)&&['card-style','card-person','card-target','card-paper','card-social','card-contacts'].includes(id)){
    const key=id.slice(5),v=key==='contacts'?event.target.checked:value;
    const valid=key==='style'?cardThemes.includes(v):key==='paper'?Object.hasOwn(paperSizes,v):
      key==='social'?Object.hasOwn(socialSizes,v):key==='target'?v==='direct'||cardToken(v):key==='person'?v==='site'||/^\d{1,2}$/.test(v):typeof v==='boolean';
    if(valid){st.cardPrefs[key]=v;st.cardPrepared=null;draw(false,'#'+id);}
    return;
  }
  else if(id==='lang')pref('lang',languages,value);
  else if(id==='appearance')pref('mode',themes,value);
  else return;
  // Preserve a partially completed non-secret form across a preference change.
  const fields=[...root.querySelectorAll('input[name]:not([type=password]):not([type=file])')].map(el=>[el.name,el.value,el.checked]);
  draw(false,'#'+id);
  for(const [name,val,tick] of fields) {
    const el=root.querySelector('input[name="'+name+'"]');
    if(el){el.value=val;el.checked=tick;}
  }
});
async function saveDraft(f){
  const s=st.space,d=st.drafts.get(s.spaceId);
  const error=draftError(d.card);
  if(error)return showError(error,f);
  if(st.conflict)return showError('conflictText',f);
  const saved=await api.save(s.spaceId,toInput(d.card,d.visibility),d.version);
  Object.assign(s,saved.draft,{version:saved.version,title:saved.draft.content.title});
  st.drafts.set(s.spaceId,editableDraft(s));
  draw(false,'#editor [type="submit"]');
  toast('saved');
}
async function confirm(action,id,values,form) {
  const s=st.spaces.find(x=>x.spaceId===id);
  if(['logout','logout-all','delete'].includes(action)){
    const data=action==='delete'?{handle:values.handle.trim().toLowerCase(),accessKey:values.accessKey.trim()}:{};
    await api.end(action,data);
    if(action==='delete')await forgetDeviceKey(st.user.userId).catch(()=>{});
    channel?.postMessage('changed');signOut();return;
  }
  if(action==='create'){
    const slug=values.slug.trim().toLowerCase(),title=values.title.trim();
    if(!validSlug(slug))return showError('invalidHandle',form);
    if(!title)return showError('nameError',form);
    const result=await api.create(slug,{title,kind:values.kind,template:values.kind==='business'?'Corporate':'Executive'});
    form.closest('dialog').close();
    loaded=0;go(editPath(result.spaceId));return;
  }
  if(action==='revoke'){
    await api.grant(st.space.spaceId,id);
    st.members=st.members.filter(m=>m.handle!==id);
    draw();toast('accessUpdated');return;
  }
  if(action==='reload'){
    const list=await api.spaces();
    const fresh=list.find(x=>x.spaceId===st.space.spaceId);
    if(!fresh||fresh.archived) throw new RequestError(404);
    st.drafts.delete(fresh.spaceId);applySpaces(list);st.space=fresh;
    st.drafts.set(fresh.spaceId,editableDraft(fresh));
    st.conflict=false;draw(true);return;
  }
  if(!s||dirtyAction(action,id)) return;
  const version=st.page==='studio'?st.drafts.get(id).version:s.version;
  const result=await api.transition(id,action,version);
  if(action==='publish') {
    s.publication=result;draw();toast('published');
  } else if(action==='unpublish'){
    const draft=await api.draft(id);
    s.publication=null;
    Object.assign(s,draft.draft,{version:draft.version,title:draft.draft.content.title});
    st.drafts.set(id,editableDraft(s));draw();toast('withdrawn');
  } else {
    await refresh();
    if(action==='restore')st.filter='all';
    draw();
  }
}
function setIdentityUser(user,next='#/app'){
  st.user=user;st.identityFlow=null;st.identityTicket=null;st.identityPair=null;st.identityKey=null;st.identityMode='create';loaded=0;
  go(next);
}
async function reloadSecurity(){
  st.identitySecurity=await api.identitySecurity();st.identityProfile=st.identitySecurity.profile;draw();
}
async function acceptProvider(result,proof,purpose){
  if(result.linked){st.identityFlow=null;st.identityMode='create';await reloadSecurity();return;}
  if(result.user){setIdentityUser(result.user,st.identityCaps?.commercial?'#/app':'#/start');return;}
  if(result.needsAccount&&result.ticket&&purpose==='login'){
    st.identityTicket={ticket:result.ticket,proof};st.identityFlow=null;st.identityMode='providerCreate';st.page='identity-entry';draw(true);return;
  }
  throw new RequestError(422);
}
async function oauthCallback(){
  const query=new URLSearchParams(location.search);let flow;
  try{flow=JSON.parse(sessionStorage.getItem('spyder.oauth')||'null');sessionStorage.removeItem('spyder.oauth');}catch{}
  history.replaceState(null,'',flow?.purpose==='link'?'/#/app/settings/security':'/#/sign-in');
  try{
    if(!flow||!['google','apple'].includes(flow.provider)||query.getAll('state').length!==1||query.getAll('code').length!==1||
      query.has('error')||query.get('state')!==flow.flowId||!query.get('code')||Date.now()>flow.expiresAt)throw Error('Invalid callback');
    st.identityCaps=await api.identityCapabilities();
    if(flow.purpose==='link'){st.user=await api.session();st.page='security';}
    else st.page='identity-entry';
    const result=await api.providerFinish(flow.provider,{purpose:flow.purpose,flowId:flow.flowId,browserProof:flow.proof,code:query.get('code')});
    await acceptProvider(result,flow.proof,flow.purpose);
  }catch{
    await route(true);showError('uiProviderError');
  }
}
async function identityAction(b){
  const {idAction:a,id}=b.dataset;
  if(a==='mode'){st.identityMode=id;st.identityFlow=null;st.identityTicket=null;st.identityPair=null;draw();return;}
  if(a==='copy')return copy(id);
  if(a==='refresh')return route(true);
  busy=true;b.disabled=true;
  try{
    if(a==='provider'){
      const purpose=st.user?'link':'login',proof=browserProof();
      const flow=await api.providerStart(id,{purpose,browserProof:proof});
      const url=new URL(flow.authorizationUrl);
      if(url.protocol!=='https:'||url.hostname!==({google:'accounts.google.com',apple:'appleid.apple.com'})[id])throw Error('Invalid authorization URL');
      sessionStorage.setItem('spyder.oauth',JSON.stringify({provider:id,purpose,proof,flowId:flow.flowId,expiresAt:Date.now()+flow.expiresIn*1000}));
      location.assign(url.href);return;
    }
    if(a==='resend'&&st.identityFlow?.email){
      await startEmail(st.identityFlow.email);toast('uiCodeResent');return;
    }
    if(a==='stepup'){st.user=await authenticatePasskey(api,{stepUp:true});await reloadSecurity();}
    else if(a==='rotate'){st.user=await api.refreshIdentity();await reloadSecurity();}
    else if(a==='revoke-key'){await api.revokePasskey(id);await reloadSecurity();}
    else if(a==='revoke-session'){await api.revokeSession(id);await reloadSecurity();}
    else if(a==='unlink'){await api.unlinkMethod(id);await reloadSecurity();}
    else if(a==='logout'||a==='logout-all'){await api.end(a);channel?.postMessage('changed');signOut();return;}
    else return;
    toast('uiUpdated');
  }catch(e){showError(codeFor(e));}
  finally{busy=false;b.disabled=false;if(queued){queued=false;route(true);}}
}
async function startEmail(email){
  const purpose=st.user?'link':'login',proof=st.identityFlow?.email===email?st.identityFlow.proof:browserProof();
  const extra=st.identityCaps?.commercial?{locale:st.lang}:{};
  const r=await api.providerStart('email',{purpose,browserProof:proof,email,...extra});
  st.identityFlow={flowId:r.flowId,proof,purpose,email};draw();
}
async function submitIdentity(id,v){
  const name=(v.handle||'').trim().toLowerCase().replace(/^@/,'');
  if(['ui-create','ui-passkey-login','ui-provider-create','ui-pair-start','ui-account-delete'].includes(id)&&!isHandle(name))throw new RequestError(422);
  if(id==='ui-create')setIdentityUser(await registerPasskey(api,{purpose:'create',handle:name,title:v.title.trim(),label:'Spyder Passkey'}),'#/start');
  else if(id==='ui-passkey-login')setIdentityUser(await authenticatePasskey(api,{handle:name,stepUp:false}),'#/start');
  else if(id==='ui-passkey-attach'){st.user=await registerPasskey(api,{purpose:'attach',label:v.label.trim(),...(v.legacyKey?{legacyKey:v.legacyKey.trim()}:{})});await reloadSecurity();}
  else if(id==='ui-email-start'){
    await startEmail(v.email.trim());
  }else if(id==='ui-email-finish'){
    const f=st.identityFlow;if(!f)throw new RequestError(422);
    await acceptProvider(await api.providerFinish('email',{purpose:f.purpose,flowId:f.flowId,browserProof:f.proof,code:v.code.trim()}),f.proof,f.purpose);
  }else if(id==='ui-provider-create'){
    const f=st.identityTicket;if(!f)throw new RequestError(422);
    setIdentityUser(await api.providerCreate({ticket:f.ticket,browserProof:f.proof,handle:name,title:st.identityCaps?.commercial?name:v.title.trim()}),
      st.identityCaps?.commercial?'#/app':'#/start');
  }else if(id==='ui-pair-start'){st.identityPair=await api.pairStart(name);draw();}
  else if(id==='ui-pair-claim'){
    const f=st.identityPair;if(!f)throw new RequestError(422);
    setIdentityUser(await api.pairClaim({flowId:f.flowId,secret:f.secret}),'#/start');
  }else if(id==='ui-pair-approve'){await api.pairApprove(v.flowId.trim());await reloadSecurity();toast('uiUpdated');}
  else if(id==='ui-key-start'){st.identityKey=await api.keyStart({purpose:'link',publicKey:v.publicKey.trim().toLowerCase()});draw();}
  else if(id==='ui-key-finish'){const f=st.identityKey;if(!f)throw new RequestError(422);await api.keyFinish({purpose:'link',flowId:f.flowId,signature:v.signature.trim().toLowerCase()});st.identityKey=null;await reloadSecurity();}
  else if(id==='ui-account-delete'){await api.deleteIdentity(name);channel?.postMessage('changed');signOut();}
}
async function submitForm(f) {
  const values=Object.fromEntries(new FormData(f));
  if(f.id.startsWith('ui-'))return submitIdentity(f.id,values);
  if(f.id==='auth'){
    const handle=values.handle.trim().replace(/^@/,'').toLowerCase();
    if(!isHandle(handle))return showError('invalidHandle',f);
    const data={handle};
    if(st.page==='register'){
      data.title=values.title.trim();
      if(!data.title)return showError('nameError',f);
    } else {
      const field=st.page==='login'?'accessKey':'recoveryKey';
      data[field]=values[field].trim();
      if(!/^[a-f0-9]{64}$/.test(data[field]))return showError('credentials',f);
    }
    const {user,keys}=await api.sign(st.page,data);
    st.user=user;st.keys=keys;
    channel?.postMessage('changed');
    if(keys) draw(true);
    else go('#/app');
  } else if(f.id==='keys'){
    await refresh();
    st.keys=null;
    const personal=st.spaces.find(s=>s.owner&&s.isDefault);
    go(personal?editPath(personal.spaceId):'#/app');
  } else if(['sig-sign','sig-request','sig-verify'].includes(f.id)){
    try{await submitSignature(f,values);}catch(e){
      if(e.status===401&&st.user)throw e;
      if(f.id==='sig-verify'){st.sigMatch=null;st.sigValid=false;st.sigPublic=null;draw();}
      else showError(e.status?codeFor(e):'sigError',f);
    }
  } else if(f.id==='sig-revoke'){
    if(!values.consent||!receiptId(f.dataset.id))throw Error('Invalid revoke');
    await api.revokeSignature(f.dataset.id);st.sigRecords=await api.signatures();draw();
  } else if(f.id==='card-issue'||f.id==='card-revoke')await submitCard(f,values);
  else if(f.id==='editor')await saveDraft(f);
  else if(f.id==='grant'){
    const handle=values.handle.trim().replace(/^@/,'').toLowerCase();
    if(!isHandle(handle)||handle===st.user.handle)return showError('invalidHandle',f);
    const member=await api.grant(st.space.spaceId,handle,{edit:!!values.edit,publish:!!values.publish});
    st.members=[...st.members.filter(m=>m.handle!==handle),member];
    draw();toast('accessUpdated');
  } else if(f.id==='confirm')await confirm(f.dataset.action,f.dataset.id,values,f);
}
root.addEventListener('submit',async event=>{
  event.preventDefault();
  if(busy)return;
  const f=event.target;
  busy=true;
  const seq=++stamp;
  f.setAttribute('aria-busy','true');
  const run=submitForm(f);
  f.inert=true;
  try {await run;}
  catch(error){
    if(stamp!==seq)return;
    if(error.status===401 && st.user && !f.id.startsWith('ui-')) return signOut(true);
    if([409,412].includes(error.status) && st.page==='studio'){
      st.conflict=true;draw(false,'[data-act="reload"]');
      root.querySelector('[data-act="reload"]')?.scrollIntoView({block:'center'});
    } else {
      f.inert=false;
      const key=error.status===404&&st.page==='people'?'memberMissing':
        error.status===403&&f.dataset.action==='delete'?'credentials':codeFor(error);
      showError(key,f);
    }
  } finally {
    f.inert=false;f.removeAttribute('aria-busy');busy=false;
    if(queued){queued=false;route(true);}
  }
});
window.addEventListener('offline',()=>{if(st.page==='verify'){++stamp;st.sigPublic=null;st.sigValid=false;st.sigMatch=null;draw();}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&st.page==='verify'&&!busy)void route(true);});
window.addEventListener('hashchange',()=>route());
window.addEventListener('beforeunload',event=>{
  if(pending()){event.preventDefault();event.returnValue='';}
});
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
channel?.addEventListener('message',()=>{
  if(!['visitor','verify'].includes(st.page)&&st.user)signOut(true);
});
draw();route();
