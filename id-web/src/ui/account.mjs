import { identityEntry, genesisView, securityView } from './identity.mjs';
import { brand, preferences, front, cardView, appearanceFields, studioPreview } from './views.mjs';
import { escapeText as esc, profileSurface, segmented } from './design.mjs';
import { icon } from './icons.mjs';
import { templates } from '../core/preview.mjs';
import { toCard, displayState, pathFor, changed } from '../core/client.mjs';
import { strings } from '../core/strings.mjs';
import { studioAppearance, studioContent } from './studio-editor.mjs';
import { signatureCenter, verificationPage } from './signature.mjs';
import { cardCenter, cardRevokeDialog, publicQR } from './card-center.mjs';

const link=(dest,caption,style='text-link',glyph='')=>`<a href="${esc(dest)}" class="${style}">${esc(caption)}${glyph?icon(glyph):''}</a>`;
const button=(action,caption,style='text-link',glyph='',id='')=>
  `<button type="button" class="${style}" data-act="${action}" data-id="${esc(id)}">${esc(caption)}${glyph?icon(glyph):''}</button>`;
const submit=(caption,glyph='arrow',css='pill red')=>`<button type="submit" class="${css}">${esc(caption)}${glyph?icon(glyph):''}</button>`;
const warning='<p class="feedback" role="alert" tabindex="-1"></p>';
const input=(label,name,value='',attrs='')=>`<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const username=t=>input(t('username'),'handle','','required maxlength="63" autocomplete="username" spellcheck="false" autocapitalize="none" placeholder="aziz"');
const secret=(t,recover=false)=>input(t(recover?'recovery':'key'),recover?'recoveryKey':'accessKey','',
  `type="password" autocomplete="${recover?'off':'current-password'}" required spellcheck="false" autocapitalize="none" maxlength="128"`);
const summaryTitle=s=>esc(s.title);
const current=s=>['public','unlisted'].includes(displayState(s));
const primary=s=>s.owner && s.isDefault;
export const editPath=id=>'#/app/spaces/'+id+'/edit';
export const memberPath=id=>'#/app/business/'+id+'/people';
const publicLink=(s,t)=>current(s)?`<a class="text-link" target="_blank" rel="noopener noreferrer" href="${esc(pathFor(s))}">${t('currentPage')}${icon('open')}</a>`:'';
const stamp=(s,t)=>`<span class="pub-state" data-level="${displayState(s)}">${t(displayState(s))}</span>`;
const siteHeader=(st,t)=>`<header class="wrap account-head">${brand(true)}${preferences(t,st)}</header>`;
function entry(st,t) {
  const mode=st.page;
  const register=mode==='register',recover=mode==='recover';
  const demo={connected:true,name:'Aziz Kodirov',path:'/@aziz',template:st.example||'Executive'};
  return `${siteHeader(st,t)}<main class="wrap entrance">
    <div class="entrance-art"><div class="tilt">${cardView(demo,t)}</div>
      <div class="sample-switch"><button type="button" data-act="prev" aria-label="${t('before')}">${icon('prev')}</button>
        <span aria-live="polite">${demo.template}</span><button type="button" data-act="next" aria-label="${t('next')}">${icon('next')}</button></div>
    </div>
    <div class="entry-form"><h1>${t(register?'register':recover?'recover':'welcome')}</h1>
    <p>${t(register?'joinText':recover?'recoverText':'loginText')}</p>
    <form id="auth" class="fields" method="post">
      ${register?input(t('displayName'),'title','','required maxlength="120" autocomplete="name"'):''}
      ${username(t)}${register?'':secret(t,recover)}
      ${warning}${submit(t(mode))}</form>
      <nav>${register?'':link('#/register',t('uiCreate'))}${mode==='login'?'':link('#/legacy/login',t('login'))}
      ${recover?'':link('#/recover',t('recover'))}</nav>
      <p class="server-note">${t('pilot')}</p>
    </div></main>`;
}
function keys(st,t) {
  return `<main class="wrap keys-screen"><h1>${t('keepKeys')}</h1><p>@${esc(st.user.handle)} · ${t('keyInfo')}</p>
    ${['accessKey','recoveryKey'].map((key,i)=>`<div class="secret-row"><div><strong>${t(i?'recovery':'key')}</strong>
      ${button(key,t('copy'))}</div><code dir="ltr">${esc(st.keys[key])}</code></div>`).join('')}
    <form id="keys" class="fields" method="post"><label class="tick"><input type="checkbox" required>${t('keysSaved')}</label>
    ${warning}${submit(t('continueToSite'))}</form></main>`;
}
const navigation=[['dashboard','home','home','#/app'],['spaces','shortSpaces','spaces','#/app/spaces'],
  ['cards','card','cards','#/app/cards'],['business','business','business','#/app/business'],['signature','sigNav','signature','#/app/signature'],['settings','account','settings','#/app/settings']];
function workspace(st,t,body) {
  const focus=st.page==='security'?'settings':st.page==='genesis'?'dashboard':['document','requests'].includes(st.page)?'signature':st.page==='people'?'business':['print','share'].includes(st.page)?'cards':st.page;
  return `<div class="workspace live-workspace"><aside><div class="word">${brand(true)}</div>
    <nav aria-label="${t('cabinet')}">${navigation.map(([page,label,glyph,href])=>
      `<a href="${href}" ${focus===page?'aria-current="page"':''}>${icon(glyph)}${page==='spaces'?`<span class="long-label">${t('spaces')}</span><span class="short-label">${t(label)}</span>`:t(label)}</a>`).join('')}</nav>
    <a class="user" href="#/app/settings"><span class="letter">${esc(st.user.handle[0].toUpperCase())}</span><span>@${esc(st.user.handle)}</span></a></aside>
    <main><div class="toolbar"><div class="on-small">${brand(true)}</div><span class="server-note">${t('localServer')}</span>${preferences(t,st)}</div>
    ${body}${warning}<p class="disclaimer">${t('pilot')}</p></main></div>`;
}
function spaceTile(s,st,t) {
  const id=s.spaceId, card=toCard(s);
  const label=s.permissions.includes('edit')?'openEditor':'inspect';
  const dirty=st.drafts.has(id) && changed(st.drafts.get(id));
  return `<article class="space live-space"><div class="space-meta">${stamp(s,t)}
    <span>${t(card.kind)}${s.owner?'':' · @'+esc(s.handle)}</span></div>
    ${s.archived?front(card,true):`<a class="view" href="${editPath(id)}" aria-label="${t(label)} · ${summaryTitle(s)}">${front(card,true)}</a>`}
    <h2>${summaryTitle(s)}</h2>
    <p>${esc(pathFor(s))}${dirty?' · '+t('edited'):current(s)&&s.publication.version!==s.version?' · '+t('pending'):''}</p>
    <div class="space-links">${s.archived?button('restore',t('restore'),'text-link','back',id):
      link(editPath(id),t(label),'text-link',label==='inspect'?'open':'edit')+publicLink(s,t)}
    ${s.owner&&!s.archived?link(memberPath(id),t('access'),'text-link','settings'):''}
    ${s.owner&&!s.isDefault&&!s.archived?button('archive',t('archive'),'text-link muted','',id):''}</div>
    </article>`;
}
function overview(st,t) {
  const home=st.page==='dashboard',business=st.page==='business';
  const scope=business?st.spaces.filter(s=>s.content.kind==='business'):st.spaces;
  const list=scope.filter(s=>st.filter==='all'?!s.archived:displayState(s)===st.filter);
  const headline=home?t('greeting')+', '+(scope.find(primary)?.title||st.user.handle).split(/\s+/)[0]+'!':t(business?'business':'mySpaces');
  return `<div class="page-title"><h1>${esc(headline)}</h1>${button('create',t('newSpace'),'pill red compact','add')}</div>
    <div class="overview-tools">${home?`<h2>${t('mySpaces')}</h2>`:segmented(['all','public','unlisted','private','archived'].map(k=>[k,t(k)]),st.filter,'filter',t('spaces'))}
      ${button('refresh',t('refresh'),'text-link muted','refresh')}</div>
    ${list.length?`<div class="space-grid">${list.map(s=>spaceTile(s,st,t)).join('')}</div>`:`<p class="empty-live">${t('noSpaces')}</p>`}`;
}
function settings(st,t) {
  return `<h1>${t('account')}</h1><div class="settings-live">
    <section><h2>@${esc(st.user.handle)}</h2>${link('#/app/settings/security',t('uiSecurity'),'pill black')}${link('#/start',t('uiGenesis'),'text-link')}${button('export',t('exportData'),'text-link','down')}
    ${button('logout',t('logout'),'pill black')}</section>
    <section><h2>${t('look')}</h2>${segmented(['system','light','dark'].map(k=>[k,t(k)]),st.mode,'mode',t('theme'))}</section>
    <section>${button('logout-all',t('logoutAll'))}${button('delete',t('deleteAccount'),'text-link danger')}</section></div>`;
}
function memberEditor(s,st,t) {
  return `${link('#/app/spaces',t('mySpaces'),'text-link','back')}<h1>${t('access')}</h1>
    <div class="people"><section><h2>${summaryTitle(s)}</h2>
      <div class="person"><strong>@${esc(s.handle)}</strong><small>${t('owner')}</small></div>
      ${st.members.map(m=>`<div class="person"><strong>@${esc(m.handle)}</strong><p>${m.permissions.map(k=>t(({edit:'editRight',publish:'publishRight'})[k]||'readDraft')).join(' · ')}</p>
        <div>${button('change',t('edit'),'text-link','edit',m.handle)}${button('revoke',t('revoke'),'text-link danger','',m.handle)}</div></div>`).join('')}
    </section><form class="fields" id="grant" method="post"><p>${t('accessText')}</p>${username(t)}
    <label class="tick"><input type="checkbox" name="edit">${t('editRight')}</label>
    <label class="tick"><input type="checkbox" name="publish">${t('publishRight')}</label>
    ${warning}${submit(t('grant'),'check')}</form></div>`;
}
export function canvasHTML(st,t,d) {
  const kind=d.card.kind;
  return studioPreview(t,{drafts:{[kind]:d.card},previewType:st.preview,previewDevice:st.device},kind);
}
export const visibilityText=(t,v)=>t(({private:'visPrivate',public:'visPublic',unlisted:'visUnlisted'})[v]);
function editor(s,st,t) {
  const d=st.drafts.get(s.spaceId), c=d.card;
  const canEdit=s.permissions.includes('edit'), canPublish=s.permissions.includes('publish');
  return `<header class="editor-bar wrap">${link('#/app/spaces',t('spaces'),'text-link','back')}<strong>Spyder Studio</strong>${stamp(s,t)}</header>
  <main class="studio studio-v3 wrap live-editor">
    <section class="studio-canvas" tabindex="-1" aria-label="${t('demo')}">
      <div class="canvas-tools">${segmented([['site',t('siteView')],['card',t('cardView')]],st.preview,'preview',t('demo'))}
        ${st.preview==='site'?segmented([['wide',t('desktop')],['phone',t('mobile')]],st.device,'device',t('layout')):''}</div>
      <div id="live-preview" class="live-preview" data-preview-kind="${st.preview}">${canvasHTML(st,t,d)}</div>
      <p class="canvas-note">${t(st.preview==='card'?'cardAppearance':'profilePreview')}</p>
    </section>
    <form id="editor" method="post" class="fields" tabindex="-1" novalidate>
      <div class="form-intro"><h1>${t(c.kind)}</h1><p>${esc(c.path)}</p></div>
      <fieldset class="fields" ${canEdit?'':'disabled'}>
        ${input(t('name'),'name',c.name,'required maxlength="120"')}
        ${input(t('role'),'role',c.role,`maxlength="80" placeholder="${t('optional')}"`)}
        <label>${t('bio')}<textarea name="bio" rows="3" maxlength="1000" placeholder="${t('optional')}">${esc(c.bio)}</textarea></label>
        ${input(t('phone'),'phone',c.phone,'type="tel" maxlength="16" placeholder="+998…"')}
        ${input(t('email'),'email',c.email,'type="email" maxlength="254" placeholder="name@example.com"')}
        <fieldset><legend>${t('template')}</legend><div class="template-grid">${templates.map(name=>
        `<button type="button" data-style="${name}" aria-pressed="${name===c.template}"><span class="swatch type-${name}"></span>${name}</button>`).join('')}</div></fieldset>
        <div class="appearance-fields"><h2>${t('appearance')}</h2>${appearanceFields(t,c)}</div>
        ${studioAppearance(c,t)}${studioContent(c,t)}
      </fieldset>
      <fieldset class="audience" ${canPublish && canEdit?'':'disabled'}><legend>${t('visibility')}</legend>
        ${segmented(['private','unlisted','public'].map(k=>[k,t(k)]),d.visibility,'visibility',t('visibility'))}
        <p>${visibilityText(t,d.visibility)}</p></fieldset>
      <div class="save-bar">
        <span role="status" id="draft-status">${t(changed(d)?'edited':canEdit?'saved':'readOnly')}</span>
        ${warning}
        ${st.conflict?`<p>${t('conflictText')}</p>${button('reload',t('reloadDraft'),'pill soft')}`:''}
        ${canEdit?submit(t('save'),'check','pill black'):''}
        ${canPublish&&d.visibility!=='private'?button('publish',t('publish'),'pill red','open',s.spaceId):''}
        ${publicLink(s,t)}
        ${current(s)?button('copy-link',t('copyLink'),'text-link','copy',s.spaceId):''}
        ${canPublish&&current(s)?button('unpublish',t('unpublish'),'text-link danger','',s.spaceId):''}
      </div>
    </form>
    <div class="studio-mobile-dock">${button('jump-preview',t('demo'),'pill soft')}${button('jump-editor',t('editor'),'pill soft')}${button('jump-save',t('accessTab'),'pill black')}</div>
  </main>`;
}
function publicSite(st,t) {
  const {snapshot,published}=st.visitor;
  const card=st.publicCard;
  return `<div class="profile-page">${siteHeader(st,t)}<main class="wrap">
    ${published.some(s=>s.slug!==snapshot.space)?`<nav class="other-pages" aria-label="${t('spaces')}">${published.map(s=>
      `<a href="${esc(pathFor({...s,handle:snapshot.handle},'public'))}" ${s.slug===snapshot.space?'aria-current="page"':''}>${esc(s.title)}</a>`).join('')}</nav>`:''}
    ${profileSurface(card,card.kind,t)}
    <div class="public-actions">${button('copy-link',t('copyLink'),'text-link','copy')}<button class="text-link" type="button" data-card-action="visitor-share">${t('cardShareLink')}${icon('open')}</button>${link('/',t('toSite'),'text-link','open')}</div>
  </main></div>`;
}
export function screen(st) {
  const t=strings(st.lang);
  if(st.keys) return keys(st,t);
  if(st.page==='identity-entry')return siteHeader(st,t)+identityEntry(st,t);
  if(['register','recover','login'].includes(st.page)) return entry(st,t);
  if(st.page==='visitor') return publicSite(st,t);
  if(st.page==='verify') return siteHeader(st,t)+verificationPage(st,t);
  if(st.page==='studio') return editor(st.space,st,t);
  if(st.page==='loading') return `<main class="wrap missing"><p role="status">${t('loading')}…</p></main>`;
  if(st.page==='error') return `${siteHeader(st,t)}<main class="wrap missing"><h1>${t(st.problem)}</h1>
    <div class="actions">${link('/',t('toSite'),'pill black')}${button('retry',t('retryNow'),'pill soft')}</div></main>`;
  const inside=st.page==='genesis'?genesisView(st,t):st.page==='security'?securityView(st,t):st.page==='settings'?settings(st,t):st.page==='people'?memberEditor(st.space,st,t):
    ['cards','print','share'].includes(st.page)?cardCenter(st,t):['signature','document','requests'].includes(st.page)?signatureCenter(st,t):overview(st,t);
  return workspace(st,t,inside);
}
export function modal(action,st,id) {
  const t=strings(st.lang);
  const s=st.spaces.find(x=>x.spaceId===id);
  const title=({delete:'deleteAccount','logout-all':'logoutAll',create:'newSpace',revoke:'revoke',reload:'reloadDraft'})[action]||action;
  if(action==='card') return `<div class="dialog-card">${cardView(st.publicCard,t)}</div>${publicQR(st,t)}${button('cancel',t('close'),'pill black')}`;
  if(action==='revoke-card')return cardRevokeDialog(st,t,id);
  const info=({archive:'archiveInfo',restore:'restoreInfo',unpublish:'unpublishInfo',delete:'deleteInfo',
    revoke:'revokeInfo',publish:'publishInfo','logout-all':'exitInfo',logout:'exitInfo',reload:'conflictText'})[action];
  return `<form method="post" id="confirm" class="fields" data-action="${action}" data-id="${esc(id)}">
    <h2 id="confirm-title">${t(title)}</h2>
    ${s?`<b>${summaryTitle(s)}</b>`:''}
    ${action==='revoke'?`<b>@${esc(id)}</b>`:''}
    ${action==='create'?`<p>${t('newText')}</p><label>${t('kind')}<select name="kind">
      <option value="personal">${t('personal')}</option><option value="business" ${st.page==='business'?'selected':''}>${t('business')}</option>
      </select></label>${input(t('name'),'title','','required maxlength="120"')}
      ${input(t('slug'),'slug','','required maxlength="63" autocapitalize="none" spellcheck="false" placeholder="business"')}
      <small id="proposed">/@${esc(st.user.handle)}/…</small>`:''}
    ${info?`<p>${t(info)}</p>`:''}
    ${action==='delete'?username(t)+secret(t):''}
    ${action==='publish'?`<div class="summary"><strong>${t(s.visibility)}</strong><p>${visibilityText(t,s.visibility)}</p>
      <p>${esc(pathFor(s,s.visibility))}</p>${['role','bio','phone','email'].filter(k=>!(k==='bio'&&s.content.studio?.showBio===false)&&!(['phone','email'].includes(k)&&s.content.studio?.showContacts===false)).map(k=>s.content[k]?`<div><b>${t(k)}</b><p>${esc(s.content[k])}</p></div>`:'').join('')}${s.content.studio?`<div><b>${t('publishSections')}</b><p>${t('publishesPhotos')}</p>${s.content.studio.sections.map(item=>`<div class="publication-item"><b>${esc(item.title)}</b>${['role','description','phone','email','url'].map(k=>item[k]?`<p>${esc(item[k])}</p>`:'').join('')}</div>`).join('')}</div>`:''}</div>`:''}
    ${warning}<div class="dialog-actions">${button('cancel',t('cancel'),'pill soft')}${submit(t(action==='create'?'create':title),'','pill red')}</div>
  </form>`;
}
