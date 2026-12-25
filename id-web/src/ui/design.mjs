import { designOf, isHandle } from '../core/preview.mjs';
import { icon } from './icons.mjs';
import { photoHTML, studioAttrs, sectionsHTML } from './studio-render.mjs';

// One escaping boundary for all user-controlled display strings.
export function escapeText(value) {
  const replacements = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
  return String(value).replace(/[&<>"']/g, ch => replacements[ch]);
}
export function safeAddress(card) {
  if(card.connected) return card.path || '@'+card.handle;
  return (isHandle(card.handle) ? card.handle : '…') + '.spyder.ac';
}
export function segmented(options, current, attribute, label) {
  return '<div class="filters segmented" role="group" aria-label="' + escapeText(label) + '">' +
    options.map(([key,title])=>'<button type="button" data-'+attribute+'="'+escapeText(key)+
      '" aria-pressed="'+(key===current)+'">'+escapeText(title)+'</button>').join('')+'</div>';
}
export function team(t) {
  return '<section class="team"><h2>'+t('team')+'</h2>'+
    [['sales','businessRole','salesText','business'],['paperwork','paperRole','papersText','edit']].map(([title,role,desc,glyph])=>
      '<div class="team-member"><span class="member-icon">'+icon(glyph)+'</span><div><b>'+t(title)+'</b><span class="member-role">'+t(role)+'</span><p>'+t(desc)+'</p></div></div>').join('')+'</section>';
}
export function profileSurface(card, space, t, {preview=false, compact=false}={}) {
  const d=designOf(card);
  const business=space==='business';
  const name=escapeText(card.name.trim() || '—');
  const title=card.connected?escapeText(card.role || ''):business?t('auto'):t('founder');
  const bio=escapeText(card.bio?.trim() || (card.connected?'':t(business?'businessBio':'personalBio')));
  const head=preview||compact?'h2':'h1';
  const attrs=Object.entries(d).map(([k,v])=>' data-'+k.replace(/[A-Z]/g,m=>'-'+m.toLowerCase())+'="'+escapeText(v)+'"').join('');
  const studio=card.connected?card.studio:null;
  const cover=studio&&card.cover!=='none'?photoHTML(card,studio.coverImage,'studio-cover-photo'):'';
  const avatar=studio?photoHTML(card,studio.avatar,'avatar studio-avatar'):'';
  return '<article class="profile-surface layout-'+card.template+(compact?' mini-profile':'')+'"'+attrs+(studio?studioAttrs(card):'')+'>'+
    (studio?photoHTML(card,studio.backgroundImage,'studio-wallpaper'):'')+
    '<div class="profile-cover type-'+card.template+'">'+(cover||(!compact?'<canvas data-art="'+card.template+'" width="960" height="604" aria-hidden="true"></canvas>':'') )+'</div>'+
    '<div class="profile-grid"><div class="profile-intro">'+
      (avatar||((business||card.connected)?'<span class="avatar monogram">'+escapeText(Array.from(card.name.trim())[0]||'—')+'</span>':'<img class="avatar" src="assets/founder.webp" alt="">'))+
      '<div class="profile-heading"><span class="profile-role">'+title+'</span><'+head+'>'+name+'</'+head+'><p class="profile-address">'+escapeText(safeAddress(card))+'</p></div>'+
      (studio?.showBio===false?'':'<div class="profile-description"><p>'+bio+'</p></div>')+
      (compact?'<span class="profile-cta">'+t('openCard')+icon('cards')+'</span>':
        '<button type="button" class="profile-cta" '+(preview?'data-preview="card"':'data-card="'+space+'"')+'>'+t('openCard')+icon('cards')+'</button>')+
    '</div><div class="profile-content">'+
      (card.connected?(studio?.showContacts===false?'':contactTile(card,t,preview))+sectionsHTML(card,t,preview):business?team(t):'<section class="profile-tile"><h2>'+t('digitalIdentity')+'</h2><div class="identity-tile"><img src="assets/SpyderSignature-v1.svg" alt=""><span>'+name+'<small>'+escapeText(safeAddress(card))+'</small></span></div></section>')+
    '</div></div></article>';
}
export function statePanel(kind,t) {
  const glyph={ready:'check',loading:'system',empty:'spaces',errorState:'close',offline:'offline'}[kind];
  return '<div class="state-panel" data-state="'+kind+'" role="status"><span class="state-icon">'+icon(glyph)+'</span><strong>'+t(kind)+'</strong>'+
    (['errorState','offline','empty'].includes(kind)?'<button type="button" class="pill soft compact" data-kit-state="ready">'+t('retry')+'</button>':'')+'</div>';
}
export function designKit(t,state) {
  const kind=state.kitState||'ready';
  const active=['ready','loading','empty','errorState','offline'];
  return '<h1>'+t('designKit')+'</h1><div class="kit-grid">'+
    '<section class="kit-panel"><h2>'+t('buttons')+'</h2><div class="kit-actions"><button type="button" class="pill red" data-action="show-dialog">'+t('primary')+icon('arrow')+'</button>'+
    '<button type="button" class="pill soft" data-action="show-dialog">'+t('secondary')+'</button><button class="pill soft" disabled>'+t('disabled')+'</button></div></section>'+
    '<section class="kit-panel"><h2>'+t('theme')+'</h2>'+segmented(['system','light','dark'].map(k=>[k,t(k)]), state.mode,'theme',t('theme'))+'</section>'+
    '<section class="kit-panel state-kit"><h2>'+t('states')+'</h2>'+segmented(active.map(k=>[k,t(k)]),kind,'kit-state',t('sampleStatus'))+statePanel(kind,t)+'</section>'+
    '<section class="kit-panel"><h2>'+t('dialog')+'</h2><button type="button" class="pill black" data-action="show-dialog">'+t('dialog')+icon('open')+'</button></section>'+
    '</div><dialog id="kit-dialog" class="design-dialog" aria-labelledby="dialog-title"><h2 id="dialog-title">'+t('dialog')+'</h2><p>'+t('dialogText')+'</p><button type="button" class="pill red" data-action="close-dialog" autofocus>'+t('close')+'</button></dialog>';
}

function contactTile(card,t,preview) {
  const links=[];
  if (/^\+[1-9][0-9]{6,14}$/.test(card.phone)) links.push(['tel:',card.phone]);
  if (/^[a-z0-9_+.\-]+@[a-z0-9.\-]+$/i.test(card.email)) links.push(['mailto:',card.email]);
  const rows=links.map(([scheme,value])=>preview
    ? `<span class="contact-line">${escapeText(value)}</span>`
    : `<a class="contact-line" href="${scheme}${escapeText(value)}">${escapeText(value)}${icon('open')}</a>`);
  return `<section class="profile-tile live-contacts"><h2>${t(links.length?'contacts':'digitalIdentity')}</h2>
    ${rows.join('') || `<div class="identity-tile"><img src="/assets/SpyderSignature-v1.svg" alt="Spyder Signature"><span>${escapeText(safeAddress(card))}</span></div>`}
    ${preview?'':`<button type="button" class="text-link" data-act="vcard">${t('saveContact')}${icon('down')}</button>`}</section>`;
}
