import { cardThemes, paperSizes, socialSizes, cardToken, profileURL, physicalURL, chooseTemplate } from '../core/cards.mjs';
import { toCard, displayState } from '../core/client.mjs';
import { escapeText as e } from './design.mjs';
import { icon } from './icons.mjs';
const b=(act,text,style='pill soft',id='',disabled=false)=>'<button type="button" class="'+style+'" data-card-action="'+act+'" data-card-key="'+e(id)+'" '+(disabled?'disabled':'')+'>'+e(text)+'</button>';
const option=(value,label,selected)=>'<option value="'+e(value)+'" '+(value===selected?'selected':'')+'>'+e(label)+'</option>';
const canvas=(id,label)=>'<canvas id="'+id+'" aria-label="'+e(label)+'" role="img" width="1440" height="908"></canvas>';
const tab=(url,label,on)=>'<a href="'+url+'" '+(on?'aria-current="page"':'')+'>'+e(label)+'</a>';
const mark=(label,kind)=>'<span class="pub-state" data-level="'+kind+'">'+e(label)+'</span>';
const ready=st=>!!st.cardPrepared;
export function activeCardSpace(st){
  const list=st.spaces.filter(s=>!s.archived);
  return list.find(s=>s.spaceId===st.cardId)||list[0];
}
export function cardSettings(st){
  const s=st.cardPrefs||{};
  return {style:cardThemes.includes(s.style)?s.style:'site',person:typeof s.person==='string'?s.person:'site',
    paper:Object.hasOwn(paperSizes,s.paper)?s.paper:'nfc',social:Object.hasOwn(socialSizes,s.social)?s.social:'story',
    contacts:s.contacts!==false,side:s.side==='back'?'back':'front',target:cardToken(s.target)?s.target:'direct'};
}
export function cardSnapshot(st,s){
  return st.cardRecord?.spaceId===s?.spaceId&&st.cardRecord?.card?st.cardRecord.card:null;
}
export function cardLinks(st,s){
  return st.cardRecord?.spaceId===s?.spaceId?st.cardRecord.links:[];
}
export function activeLink(st,s){
  const links=cardLinks(st,s)||[];
  return links.find(k=>k.id===cardSettings(st).target&&!k.revoked)||null;
}
export function cardShareURL(st,s,origin,mode){
  const card=cardSnapshot(st,s);
  if(!card)return null;
  try{
    if(mode==='physical')return activeLink(st,s)?physicalURL(origin,activeLink(st,s).id):null;
    if(mode==='print'&&activeLink(st,s))return physicalURL(origin,activeLink(st,s).id);
    return profileURL(origin,card);
  }catch{return null;}
}
function address(url,t){return url?'<div class="card-address"><code>'+e(url)+'</code>'+b('copy',t('copy'),'text-link')+'</div>':'';}
function settings(st,s,t,mode,card){
  const p=cardSettings(st),disabled=!card;
  const people=(card?.studio?.sections||[]).map((item,i)=>({item,i})).filter(({item})=>item.kind==='person');
  return '<section class="card-panel card-options fields"><h2>'+t('cardStyle')+'</h2>'+
    '<label>'+t('cardStyle')+'<select id="card-style">'+cardThemes.map(x=>option(x,x==='site'?t('cardSiteStyle'):x,p.style)).join('')+'</select></label>'+
    (people.length?'<label>'+t('cardPerson')+'<select id="card-person">'+option('site',t('cardSitePerson'),p.person)+people.map(({item,i})=>option(String(i),item.title,p.person)).join('')+'</select></label><p class="card-hint">'+t('cardSameSite')+'</p>':'')+
    (mode==='print'?'<label>'+t('cardPrintSize')+'<select id="card-paper">'+Object.entries(paperSizes).map(([k,[w,h]])=>option(k,(k==='nfc'?'NFC · ':'')+w+' × '+h+' mm',p.paper)).join('')+'</select></label>'+
      '<label>'+t('cardPrintTarget')+'<select id="card-target">'+option('direct',t('cardDirect'),p.target)+(cardLinks(st,s)||[]).filter(k=>!k.revoked).map(k=>option(k.id,k.label,p.target)).join('')+'</select></label>':'')+
    (['virtual','print'].includes(mode)?'<label class="tick"><input type="checkbox" id="card-contacts" '+(p.contacts?'checked':'')+'>'+t('cardContactToggle')+'</label>':'')+
    (mode==='share'?'<label>'+t('cardSocialFormat')+'<select id="card-social">'+[['story','cardStory'],['portrait','cardPortrait'],['square','cardSquare'],['wide','cardWide']].map(([v,key])=>option(v,t(key),p.social)).join('')+'</select></label>':'')+
    '<p class="card-hint">'+t('cardTruncate')+'</p></section>';
}
function physical(st,s,t,card,url){
  const links=cardLinks(st,s)||[],selected=activeLink(st,s);
  return '<section class="card-panel physical-links"><div class="card-panel-heading"><h2>'+t('physicalCard')+'</h2></div>'+
    (!s.owner?'<p>'+t('cardOwnerOnly')+'</p>':
      '<p>'+t('cardLinkHelp')+'</p>'+
      (card?'<form id="card-issue" class="fields" method="post"><label>'+t('cardLabel')+'<input name="label" required maxlength="60" placeholder="'+e(t('cardLabelExample'))+'"></label><button type="submit" class="pill black">'+t('cardIssue')+icon('add')+'</button><p class="feedback" role="alert" tabindex="-1"></p></form>':'<p>'+t('cardLinkClosed')+'</p>')+
      '<div class="card-list">'+(links.length?links.map(k=>'<article class="card-link-row"><div><strong>'+e(k.label)+'</strong>'+mark(t(k.revoked?'cardRevoked':'cardActive'),k.revoked?'private':'public')+'</div>'+
        (!k.revoked?'<div class="card-row-actions">'+b('select-link',t('inspect'),selected===k?'pill black compact':'pill soft compact',k.id)+b('confirm-revoke',t('cardRevoke'),'text-link danger',k.id)+'</div>':'')+'</article>').join(''):'<p>'+t('cardNone')+'</p>')+'</div>')+'</section>'+
    (selected&&card?'<section class="card-panel provision"><h2>'+e(selected.label)+'</h2>'+address(url,t)+
      '<div class="card-qr-row"><canvas id="card-qr" width="512" height="512" role="img" aria-label="QR"></canvas><div class="fields">'+b('qr',t('cardSaveQR'))+b('ndef',t('cardNDEF'))+b('write',t('cardWrite'),'pill black','',!st.nfcAvailable)+'</div></div>'+
      '<p>'+t(st.nfcAvailable?'cardNFCInstructions':'cardNFCUnsupported')+'</p><a class="text-link" href="#/app/print">'+t('cardUsePrint')+icon('arrow')+'</a>'+(ready(st)?'<div class="card-ready">'+b('download-ready',t('cardDownloadReady'),'pill black')+'</div>':'')+'</section>':'');
}
function output(st,t,mode,enabled){
  const off=!enabled;
  const prepared=ready(st)?'<div class="card-ready" role="status"><strong>'+t('cardReady')+'</strong><div class="card-output-actions">'+b('download-ready',t('cardDownloadReady'),'pill black')+(st.cardPrepared.shareable?b('share-ready',t('cardShareFile')):'')+'</div></div>':'';
  if(mode==='print')return '<section class="card-panel card-export"><h2>'+t('printCard')+'</h2><p>'+t('cardPrintDetails')+'</p><div class="card-output-actions">'+b('pdf',t('cardPDF'),'pill red','',off)+b('front-png',t('cardFrontPNG'),'pill soft','',off)+b('back-png',t('cardBackPNG'),'pill soft','',off)+'</div>'+prepared+'</section>';
  if(mode==='share')return '<section class="card-panel card-export"><h2>'+t('shareCard')+'</h2><p>'+t('cardSocialHelp')+'</p><div class="card-output-actions">'+b('social-png',t('cardSavePNG'),'pill red','',off)+b('video',t('cardVideo'),'pill black','',off||!st.videoAvailable)+b('share-url',t('cardShareLink'),'pill soft','',off)+'</div>'+
    (!st.videoAvailable?'<p class="card-hint">'+t('cardVideoUnsupported')+'</p>':'')+prepared+'</section>';
  return '<section class="card-panel card-export"><h2>'+t('shareCard')+'</h2><div class="card-output-actions">'+b('share-url',t('cardShareLink'),'pill red','',off)+b('virtual-png',t('cardSavePNG'),'pill soft','',off)+b('qr',t('cardSaveQR'),'pill soft','',off)+b('vcf',t('cardSaveVCF'),'pill soft','',off)+'</div>'+prepared+'</section>';
}
export function cardCenter(st,t){
  const list=st.spaces.filter(x=>!x.archived),s=activeCardSpace(st),mode=st.page==='print'?'print':st.page==='share'?'share':st.cardMode==='physical'?'physical':'virtual',p=cardSettings(st);
  const tabs='<nav class="card-tabs" aria-label="Spyder Card">'+tab('#/app/cards',t('virtualCard'),mode==='virtual')+tab('#/app/cards?mode=nfc',t('physicalCard'),mode==='physical')+tab('#/app/print',t('printCard'),mode==='print')+tab('#/app/share',t('shareCard'),mode==='share')+'</nav>';
  if(!s)return '<h1>Spyder Card</h1>'+tabs+'<p>'+t('cardEmpty')+'</p>';
  const card=cardSnapshot(st,s);
  const url=st.cardOrigin?cardShareURL(st,s,st.cardOrigin,mode):null;
  const draft=toCard(s);
  const size=mode==='print'?paperSizes[p.paper]:mode==='share'?socialSizes[p.social]:[85.6,53.98];
  const privateNote=card?'': '<p class="card-alert">'+t('cardPublishFirst')+' <a class="text-link" href="#/app/spaces/'+e(s.spaceId)+'/edit">'+t('openEditor')+icon('open')+'</a></p>';
  const active=card?displayState(s):'private';
  return '<div class="card-title"><h1>Spyder Card</h1>'+mark(t(active),active)+'</div>'+tabs+
    '<label class="fields card-select">'+t('chooseSpace')+'<select id="card-picker">'+list.map(v=>option(v.spaceId,v.title+' · @'+v.handle,s.spaceId)).join('')+'</select></label>'+
    '<div class="card-status"><div><strong>'+t(card?'cardPublished':'cardPrivate')+'</strong>'+
    (card&&s.publication?.version!==s.version?'<p>'+t('cardPending')+'</p>':'')+'</div></div>'+privateNote+
    (st.cardOrigin?.startsWith('http://127.0.0.1:')?'<p class="card-local">'+t('cardLocal')+'</p>':'')+
    '<div class="card-layout"><div class="card-stage"><div class="card-stage-heading"><h2>'+t(mode==='share'?'shareCard':'cardVisual')+'</h2>'+
    (mode!=='share'&&mode!=='print'?'<div class="card-sides" role="group" aria-label="'+t('cardVisual')+'">'+
       ['front','back'].map(k=>'<button type="button" data-card-action="side" data-card-key="'+k+'" aria-pressed="'+(p.side===k)+'">'+t(k==='front'?'cardFace':'cardBack')+'</button>').join('')+'</div>':'<span>'+size.join(' × ')+(mode==='print'?' mm':' px')+'</span>')+'</div>'+
    (mode==='share'?'<div class="card-image social-image">'+canvas('social-preview',t('shareCard'))+'</div>':mode==='print'?'<div class="print-preview"><figure>'+canvas('card-front',t('cardFace'))+'<figcaption>'+t('cardFace')+'</figcaption></figure><figure>'+canvas('card-back',t('cardBack'))+'<figcaption>'+t('cardBack')+'</figcaption></figure></div>':
       '<div class="card-image">'+canvas('card-preview',t(p.side==='front'?'cardFace':'cardBack'))+'</div>')+
    '<p class="card-art-status" role="status">'+t('loading')+'…</p>'+
    (url?address(url,t):'')+'<div class="card-stage-foot"><span>'+e(card?.name||draft.name)+'</span><span>'+e(chooseTemplate(card||draft,p.style))+'</span></div></div>'+
    '<div class="card-control">'+(mode==='physical'?physical(st,s,t,card,url):settings(st,s,t,mode,card)+output(st,t,mode,!!url))+'</div></div>'+
    '<p class="card-hint">'+t('cardNotVerified')+'</p>';
}
export function cardRevokeDialog(st,t,id){
  const s=activeCardSpace(st),item=cardLinks(st,s).find(k=>k.id===id&&!k.revoked);
  if(!item)return '';
  return '<form id="card-revoke" method="post" class="fields" data-card-key="'+e(id)+'"><h2 id="confirm-title">'+t('cardRevoke')+'</h2><strong>'+e(item.label)+'</strong><p>'+t('cardRevokeInfo')+'</p><p class="feedback" role="alert" tabindex="-1"></p><div class="dialog-actions"><button type="button" data-act="cancel" class="pill soft">'+t('cancel')+'</button><button class="pill red" type="submit">'+t('cardRevoke')+'</button></div></form>';
}
export function publicQR(st,t){
  return '<section class="public-qr"><canvas id="public-qr" width="512" height="512" role="img" aria-label="QR"></canvas><div><strong>'+t('scanOpen')+'</strong><p>'+e(st.publicCard.path)+'</p>'+b('visitor-share',t('cardShareLink'),'text-link')+b('visitor-qr',t('cardSaveQR'),'text-link')+'</div></section>';
}
