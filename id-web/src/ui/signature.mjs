import { escapeText as esc } from './design.mjs';
import { icon } from './icons.mjs';
import { displayState } from '../core/client.mjs';
import { verificationURL } from '../core/signature.mjs';
import { qrMatrix } from '../vendor/qr.mjs';
import { canvasBlob } from './card-art.mjs';
const mark='/assets/SpyderSignature-v1.svg';
const sigLink=id=>'#/app/signature/documents/'+id;
const btn=(action,name,id='',style='text-link')=>`<button class="${style}" type="button" data-sig-action="${action}" data-id="${esc(id)}">${esc(name)}</button>`;
const warning='<p class="feedback" role="alert" tabindex="-1"></p>';
const date=(seconds,lang)=>new Date(seconds*1000).toLocaleString(lang,{dateStyle:'medium',timeStyle:'short'});
const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
const file=(t)=>`<label class="sig-file">${t('sigFile')}<input type="file" name="file" required><small>${t('sigFileLimit')}</small></label>`;
const title=(t,value='')=>`<label>${t('sigLabel')}<input name="label" maxlength="120" required value="${esc(value)}"></label>`;
const scope=(st,t)=>`<label>${t('sigScope')}<select name="scope"><option value="">${t('sigPersonal')} · @${esc(st.user.handle)}</option>${st.spaces.filter(s=>s.owner&&s.content.kind==='business'&&['public','unlisted'].includes(displayState(s))&&s.publication.version===s.version).map(s=>`<option value="${esc(s.spaceId)}">${esc(s.title)}</option>`).join('')}</select></label>`;
const consent=t=>`<label class="tick sig-consent"><input type="checkbox" name="consent" required>${t('sigConsent')}</label>`;
function tabs(st,t){return `<nav class="sig-tabs" aria-label="Spyder Signature"><a href="#/app/signature" ${st.page!=='requests'?'aria-current="page"':''}>${t('sigDocuments')}</a><a href="#/app/signature/requests" ${st.page==='requests'?'aria-current="page"':''}>${t('sigRequests')}</a></nav>`;}
function hero(t){return `<div class="sig-hero"><div><h1>Spyder Signature</h1><p>${t('sigIntro')}</p><div class="sig-meta">${t('sigLocalIdentity')} · ECDSA P-256</div></div><img src="${mark}" alt="Spyder Signature" width="152" height="152"></div>`;}
function fileForm(st,t,request=null){
  return `<form class="fields sig-form" id="sig-sign" method="post" data-request="${esc(request?.id||'')}"><h2>${t('sigNew')}</h2>${request?`<p>${t('sigRequestFrom')} @${esc(request.sender)} · ${esc(request.label)}</p>`:''}${title(t,request?.label||'')}${scope(st,t)}${file(t)}${consent(t)}${warning}<button class="pill red" type="submit">${t('sigSign')}${icon('check')}</button><small>${t('sigPrivacy')}</small></form>`;
}
function receiptList(st,t){
  return `<section class="sig-panel"><h2>${t('sigHistory')}</h2>${st.sigRecords.length?st.sigRecords.map(r=>`<a class="sig-row" href="${sigLink(r.proof.receiptId)}"><span class="sig-row-icon">${icon('signature')}</span><span><strong>${esc(r.label)}</strong><small>${esc(r.proof.business||'@'+r.proof.handle)} · ${date(r.proof.createdAt,st.lang)}</small></span><span class="sig-state" data-state="${r.revokedAt?'revoked':'issued'}">${t(r.revokedAt?'sigRevoked':'sigIssued')}</span>${icon('next')}</a>`).join(''):`<p class="sig-empty">${t('sigNoDocuments')}</p>`}</section>`;
}
function proofMeta(r,t,lang){const p=r.proof;
  return `<dl class="sig-proof"><div><dt>${t('sigSigner')}</dt><dd>@${esc(p.handle)}</dd></div><div><dt>${t('sigScope')}</dt><dd>${p.scope==='business'?esc(p.business):t('sigPersonal')}</dd></div><div><dt>${t('sigDate')}</dt><dd>${esc(date(p.createdAt,lang))}</dd></div><div><dt>${t('sigSize')}</dt><dd>${size(p.bytes)}</dd></div><div><dt>SHA-256</dt><dd class="sig-code"><code>${esc(p.digest)}</code></dd></div><div><dt>${t('sigIdentity')}</dt><dd>${t('sigLocalIdentity')}</dd></div><div><dt>${t('sigBlockchain')}</dt><dd>${t('sigNotAnchored')}</dd></div><div><dt>${t('sigCommitment')}</dt><dd class="sig-code"><code>${esc(r.commitment)}</code></dd></div></dl>`;
}
function detail(st,t){
  const r=st.sigRecords.find(r=>r.proof.receiptId===st.sigId);
  if(!r)return `<h1>${t('unavailable')}</h1><a href="#/app/signature">${t('sigDocuments')}</a>`;
  const id=r.proof.receiptId;
  return `<a class="text-link" href="#/app/signature">${icon('back')}${t('sigDocuments')}</a><div class="sig-detail-head"><h1>${esc(r.label)}</h1><span class="sig-state" data-state="${r.revokedAt?'revoked':'issued'}">${t(r.revokedAt?'sigRevoked':'sigIssued')}</span></div><div class="sig-grid"><section class="sig-panel sig-certificate"><img src="${mark}" alt="Spyder Signature" width="168" height="168"><h2>${esc(r.proof.business||'@'+r.proof.handle)}</h2><small>${t('sigVisualOnly')}</small><canvas data-sig-qr="${id}" width="144" height="144" aria-label="${t('sigVerify')}"></canvas><a class="pill black" target="_blank" rel="noopener noreferrer" href="/verify/${id}">${t('sigVerify')}${icon('open')}</a>${btn('copy',t('sigCopy'),id)}${btn('download',t('sigDownload'),id,'pill soft')}${!r.revokedAt?btn('stamp',t('sigStamp'),id,'pill soft'):''}<small>${t('sigNotAnchored')}</small></section><section class="sig-panel"><h2>${t('sigProof')}</h2>${proofMeta(r,t,st.lang)}${!r.revokedAt?`<form method="post" id="sig-revoke" data-id="${id}" class="fields"><label class="tick"><input type="checkbox" required name="consent">${t('sigRevokeConfirm')}</label>${warning}<button class="text-link danger" type="submit">${t('sigRevoke')}</button></form>`:''}</section></div>`;
}
function requests(st,t){
  const incoming=st.sigRequests.filter(r=>r.recipient===st.user.handle),outgoing=st.sigRequests.filter(r=>r.sender===st.user.handle);
  const selected=incoming.find(r=>r.id===st.sigRequest&&r.state==='pending');
  const group=(list,received)=>`<section class="sig-panel"><h2>${t(received?'sigIncoming':'sigOutgoing')}</h2>${list.length?list.map(r=>`<article class="sig-request"><strong>${esc(r.label)}</strong><small>@${esc(received?r.sender:r.recipient)} · ${size(r.bytes)} · ${t('sigReq_'+r.state)}</small><div class="sig-actions">${r.state==='pending'?`${received?btn('accept',t('sigAccept'),r.id,'pill black compact'):''}${btn('close-request',t(received?'sigDecline':'sigCancel'),r.id)}`:''}${r.receiptId?`<a class="text-link" target="_blank" rel="noopener noreferrer" href="/verify/${esc(r.receiptId)}">${t('sigVerify')}</a>`:''}</div></article>`).join(''):`<p class="sig-empty">${t('sigNoRequests')}</p>`}</section>`;
  return `<div class="sig-grid"><div>${group(incoming,true)}${group(outgoing,false)}</div>${selected?fileForm(st,t,selected):`<form class="fields sig-form" method="post" id="sig-request"><h2>${t('sigRequestNew')}</h2><label>${t('sigRecipient')}<input name="recipient" required maxlength="63" placeholder="aziz" spellcheck="false" autocapitalize="none"></label>${title(t)}${file(t)}<p>${t('sigRequestHint')}</p>${warning}<button class="pill red" type="submit">${t('sigSend')}${icon('arrow')}</button></form>`}</div>`;
}
export function signatureCenter(st,t){return (st.page==='document'?'':hero(t))+tabs(st,t)+(st.page==='document'?detail(st,t):st.page==='requests'?requests(st,t):`<div class="sig-grid">${fileForm(st,t)}${receiptList(st,t)}</div>`);}
export function verificationPage(st,t){
  const r=st.sigPublic,valid=st.sigValid,match=st.sigMatch;
  return `<main class="wrap sig-public"><div class="sig-public-intro"><img src="${mark}" width="124" height="124" alt="Spyder Signature"><h1>${t('sigVerification')}</h1><p>${t('sigVerificationHint')}</p></div>${r&&valid?`<section class="sig-panel"><div class="sig-result" data-state="${r.revokedAt?'revoked':match===true?'match':match===false?'mismatch':'unchecked'}"><h2>${t(r.revokedAt?'sigRevoked':match===true?'sigMatch':match===false?'sigMismatch':'sigUnchecked')}</h2><p>${t(r.revokedAt?'sigRevokedHint':match===true?'sigMatchHint':match===false?'sigMismatchHint':'sigUncheckedHint')}</p>${match!==null&&st.sigCheckedName?`<small>${esc(st.sigCheckedName)}</small>`:''}</div>${!r.revokedAt?`<form class="fields" id="sig-verify" method="post">${file(t)}${warning}<button class="pill black" type="submit">${t('sigCheckFile')}${icon('check')}</button></form>`:''}${proofMeta(r,t,st.lang)}</section>`:`<section class="sig-panel"><h2>${t('sigUnavailable')}</h2><p>${t('sigUnavailableHint')}</p>${btn('retry',t('retryNow'),'','pill black')}</section>`}<p class="sig-disclaimer">${t('sigLegal')}</p><a class="text-link" href="/">Spyder ID${icon('open')}</a></main>`;
}
function paintQR(canvas,url){
  const matrix=qrMatrix(url),n=matrix.length,ctx=canvas.getContext('2d'),scale=Math.floor(canvas.width/(n+8)),offset=Math.floor((canvas.width-scale*n)/2);
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#121212';
  matrix.forEach((row,y)=>row.forEach((bit,x)=>{if(bit)ctx.fillRect(offset+x*scale,offset+y*scale,scale,scale);}));
}
export function hydrateSignature(root,origin){for(const c of root.querySelectorAll('[data-sig-qr]')){try{paintQR(c,verificationURL(origin,c.dataset.sigQr));}catch{c.hidden=true;}}}
export async function sealPNG(r,origin){
  if(r.revokedAt)throw Error('Revoked');
  const diameter=1000,c=document.createElement('canvas');c.width=diameter;c.height=diameter;const ctx=c.getContext('2d');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,diameter,diameter);
  const img=new Image();img.src=mark;await img.decode();
  ctx.drawImage(img,260,35,480,480);ctx.fillStyle='#151515';ctx.textAlign='center';ctx.font='bold 36px system-ui';
  ctx.fillText('Spyder Signature',500,560);
  ctx.font='28px system-ui';ctx.fillText(r.proof.business?r.proof.business+' · @'+r.proof.handle:'@'+r.proof.handle,500,612,880);
  const qr=document.createElement('canvas');qr.width=240;qr.height=240;paintQR(qr,verificationURL(origin,r.proof.receiptId));ctx.drawImage(qr,380,632);
  ctx.font='20px system-ui';ctx.fillText(r.proof.receiptId,500,900);ctx.font='19px system-ui';ctx.fillText((r.proof.scope==='business'?'BUSINESS SEAL':'PERSONAL SEAL')+' · VERIFY ORIGINAL · NOT ANCHORED',500,944,940);
  if(origin.startsWith('http:'))ctx.fillText('LOCAL TEST',500,974);
  return canvasBlob(c);
}
