import { templates, themes, spaces, displayURL, designOptions, designOf } from '../core/preview.mjs';
import { translator, languages } from '../core/locale.mjs';
import { icon } from './icons.mjs';
import { escapeText, safeAddress, segmented, team, profileSurface, designKit } from './design.mjs';

const symbol = 'assets/spyder-symbol-white.png';
const signature = 'assets/SpyderSignature-v1.svg';
const editLink = space => '#/app/spaces/' + space + '/edit';
const to = (href,label,style = 'pill',glyph = 'arrow') =>
  `<a class="${style}" href="${href}">${label}${glyph ? icon(glyph) : ''}</a>`;

export function brand(connected=false) {
  return `<a href="${connected?'/':'#/'}" class="brand" aria-label="Spyder ID">
    <img class="brand-light" src="${connected?'/':''}assets/spyder-symbol-black.png" alt="">
    <img class="brand-dark" src="${connected?'/':''}${symbol}" alt="">spyder<span>ID</span></a>`;
}
export function preferences(t, state) {
  return `<div class="preferences">
    <label class="language"><select aria-label="${t('lang')}" id="lang">${languages.map(l =>
      `<option value="${l}" ${l === state.lang ? 'selected' : ''}>${l.toUpperCase()}</option>`).join('')}</select>${icon('down')}</label>
    <label class="theme-picker">${icon({light:'sun',dark:'moon',system:'system'}[state.mode])}
      <select id="appearance" aria-label="${t('theme')}">${themes.map(mode =>
        `<option value="${mode}" ${state.mode===mode?'selected':''}>${t(mode)}</option>`).join('')}</select></label>
  </div>`;
}
const demo = t => `<span class="demo">${t('demo')}</span>`;
function header(t,state,active) {
  return `<header class="site-head"><div class="wrap"><div class="brand-group">${brand()}${demo(t)}</div>
    <nav aria-label="Spyder ID">
      ${[['overview','#/','home'],['templates','#/templates','templates'],['spaces','#/app/spaces','spaces']].map(([key,link,view]) =>
        `<a href="${link}" ${active===view?'aria-current="page"':''}>${t(key)}</a>`).join('')}
    </nav><div class="tools">${preferences(t,state)}${to('#/app',t('cabinet'),'pill black compact','open')}</div></div>
  </header>`;
}

export function front(card,small=false) {
  const {name,template} = card;
  return `<span class="face type-${template}">
    <canvas width="${small?720:1440}" height="${small?453:906}" data-art="${template}" aria-hidden="true"></canvas>
    <span class="card-line"><span class="card-logo"><img src="${card.connected?'/':''}${symbol}" alt="">spyder <span>ID</span></span>${icon('nfc')}</span>
    <span class="identity"><strong class="${name.length>22?'long':''}">${escapeText(name)}</strong><span>${escapeText(safeAddress(card))}</span></span>
    <img alt="" class="stamp" src="${card.connected?'/':''}${signature}"></span>`;
}
export function cardView(card,t) {
  return `<button type="button" class="physical" aria-label="${t('flip')}" aria-describedby="card-details" aria-pressed="false" data-action="flip">
    <span id="card-details" hidden>${escapeText(card.name)} · ${escapeText(safeAddress(card))}</span>
    ${front(card)}<span class="reverse" hidden><img src="${card.connected?'/':''}${signature}" alt="Spyder Signature">
      <strong>Spyder Signature</strong><span>${t('signature')}</span></span>
  </button>`;
}
function gallery(t,state,isHome) {
  return `<section class="gallery wrap"><div class="section-title">
    ${isHome?`<h2>${t('gallery')}</h2>`:`<h1>${t('templates')}</h1>`}
    <div class="filters" aria-label="${t('templates')}">${['all','personalStyles','businessStyles'].map((f,i)=>
      `<button data-filter="${i}" aria-pressed="${state.filter===i}">${t(f)}</button>`).join('')}</div>
    </div><div class="examples">${templates.filter(type => !state.filter ||
      (['Corporate','Executive'].includes(type)? 2 : 1) === state.filter)
      .map(template => {
        const space=['Corporate','Executive'].includes(template)?'business':'personal';
        const card={...state.data[space],template, ...designOf({})};
        return `<article class="example gallery-example"><div class="gallery-preview" aria-hidden="true">
          ${profileSurface(card,space,t,{compact:true})}<div class="gallery-card">${front(card,true)}</div></div>
          <div class="example-name"><div><strong>${template}</strong><small>${t('layout'+template)}</small></div><button type="button" class="gallery-select" data-space="${space}" data-template="${template}" aria-label="${t('select')} ${template}">${icon('open')}</button></div>
          </article>`;
      }).join('')}</div></section>`;
}
function marketing(t,state,isHome) {
  const card = { ...state.data.personal, template: state.showcase ?? state.data.personal.template };
  return `${header(t,state,isHome?'home':'templates')}<main class="site">
    ${isHome ? `<section class="hero wrap">
      <div class="message">
        <h1>${t('heroA')}<br><span>${t('heroB')}</span></h1>
        <p>${t('intro')}</p>
        <div class="actions">${to(editLink('personal'),t('customize'),'pill red')}
          ${to('#/@'+card.handle, t('profile'), 'text-link', 'open')}</div>
      </div>
      <div class="stage">
        <div class="tilt">${cardView(card,t)}</div>
        <div class="switcher">
          <button data-step="-1" aria-label="${t('before')}">${icon('prev')}</button>
          <span aria-live="polite">${card.template}</span>
          <button data-step="1" aria-label="${t('next')}">${icon('next')}</button>
        </div>
      </div>
    </section>` : ''}
    ${gallery(t,state,isHome)}
    <footer class="wrap">${brand()}<span>${t('local')}</span></footer></main>`;
}
const navItems = [['dashboard','home','home','#/app'],['spaces','spaces','spaces','#/app/spaces'],
  ['cards','card','cards','#/app/cards'],['business','business','business','#/app/business'],
  ['settings','account','settings','#/app/settings']];

function workspace(t,state,key,content) {
  return `<div class="workspace">
    <aside><div class="word">${brand()}</div>
      <nav aria-label="${t('cabinet')}">${navItems.map(([page,label,glyph,href]) =>
        `<a href="${href}" ${page===key?'aria-current="page"':''}>${icon(glyph)}${page==='spaces'
          ? `<span class="long-label">${t(label)}</span><span class="short-label">${t('shortSpaces')}</span>`
          : t(label)}</a>`).join('')}</nav>
      <a class="user" href="#/app/settings"><img src="assets/founder.webp" alt=""><span>${escapeText(state.data.personal.name)}</span></a>
    </aside>
    <main>
      <div class="toolbar"><div class="on-small">${brand()}</div>${demo(t)}${preferences(t,state)}</div>
      ${content}
      <p class="disclaimer">${t('local')}</p>
    </main>
  </div>`;
}
function chooser(t,state) {
  return `<div class="space-grid">${spaces.map(space => {
    const card = state.data[space];
    return `<article class="space">
      <a href="#/@${card.handle}" class="view">${front(card,true)}<h3>${t(space)} ${icon('open')}</h3></a>
      <div class="space-links">${to(editLink(space),t('edit'),'text-link','edit')}<button class="text-link" data-card="${space}">${t('card')} ${icon('cards')}</button></div>
    </article>`;
  }).join('')}</div>`;
}
function workspaceContent(t,state,key) {
  const selected = key==='business'?'business':state.selected;
  const card = state.data[selected];
  switch (key) {
    case 'dashboard':
    case 'spaces':
      return `<h1>${key==='dashboard'?t('greeting')+', '+ escapeText(state.data.personal.name.split(' ')[0])+'!':t('mySpaces')}</h1>
        ${key==='dashboard'?`<h2>${t('mySpaces')}</h2>`:''}${chooser(t,state)}
        ${to('#/templates',t('seeAll'),'pill soft')}`;
    case 'cards':
    case 'business':
      return `<h1>${t(key==='business'?'business':'myCard')}</h1>
        ${key==='cards'?`<div class="filters">${spaces.map(space=>
          `<button data-card="${space}" aria-pressed="${selected===space}">${t(space)}</button>`).join('')}</div>`:''}
        <div class="focused">${cardView(card,t)}</div><div class="actions">
        ${to(editLink(selected),t('edit'),'pill red','edit')}
        ${to('#/@'+card.handle,t('profile'),'text-link','open')}</div>
        ${key==='business'?team(t):''}`;
    case 'design':
      return designKit(t,state);
    case 'settings':
      return `<h1>${t('account')}</h1><section class="settings panel">
        <h2>${t('demoData')}</h2><div><b>${escapeText(state.data.personal.name)}</b>
        <p>${displayURL(state.data.personal)}</p></div>
        <h2>${t('look')}</h2>
        <div class="filters">${themes.map(mode=>`<button data-theme="${mode}" aria-pressed="${mode===state.mode}">${t(mode)}</button>`).join('')}</div>
        <button class="pill soft" data-action="reset">${t('reset')}</button>
        <span role="status" id="notice"></span>${to('#/design',t('designKit'),'text-link','open')}</section>`;
  }
}
export function studioPreview(t,state,space) {
  const card=state.drafts[space];
  const preview=state.previewType||'site';
  return preview==='card'
    ? `<div class="card-preview">${cardView(card,t)}</div>`
    : `<div class="device-preview" data-device="${state.previewDevice||'wide'}"><div class="device-bar"><span class="device-lights" aria-hidden="true"><i></i><i></i><i></i></span><span>${escapeText(safeAddress(card))}</span></div>${profileSurface(card,space,t,{preview:true})}</div>`;
}
function studio(t,state,space) {
  const card=state.drafts[space], d=designOf(card);
  const preview=state.previewType||'site', device=state.previewDevice||'wide';
  const settings=appearanceFields(t,d);
  return `<header class="editor-bar wrap">
    <a href="#/app/spaces" class="text-link">${icon('back')}${t('spaces')}</a>
    <strong>Spyder Studio</strong>${demo(t)}</header>
    <main class="studio studio-v3 wrap">
      <section class="studio-canvas" tabindex="-1" aria-label="${t('demo')}">
        <div class="canvas-tools">${segmented([['site',t('siteView')],['card',t('cardView')]],preview,'preview',t('demo'))}
        ${preview==='site'?segmented([['wide',t('desktop')],['phone',t('mobile')]],device,'device',t('layout')):''}</div>
        <div id="live-preview" class="live-preview" data-preview-kind="${preview}">${studioPreview(t,state,space)}</div>
        <p class="canvas-note">${t(preview==='card'?'cardAppearance':'profilePreview')}</p>
      </section>
      <form id="editor" novalidate tabindex="-1">
        <div class="form-intro"><h1>${t('customize')}</h1><p>${t(space)} · ${escapeText(state.data[space].name)}</p></div>
        <label>${t('name')}<input name="name" value="${escapeText(card.name)}" maxlength="40" required aria-describedby="error"></label>
        <label>${t('address')}<span class="url-field"><input name="handle" value="${escapeText(card.handle)}" maxlength="63" autocapitalize="none" spellcheck="false" aria-describedby="error" required><span>.spyder.ac</span></span></label>
        <label>${t('bio')}<textarea name="bio" maxlength="160" rows="3" aria-describedby="error" placeholder="${t(space==='business'?'businessBio':'personalBio')}">${escapeText(card.bio||'')}</textarea></label>
        <fieldset><legend>${t('template')}</legend><div class="template-grid">${templates.map(name =>
        `<button type="button" data-style="${name}" aria-pressed="${name===card.template}"><span class="swatch type-${name}"></span>${name}</button>`).join('')}</div></fieldset>
        <div class="appearance-fields"><h2>${t('appearance')}</h2>${settings}</div>
        <div role="alert" id="error"></div>
        <button type="submit" class="pill red">${t('apply')}${icon('check')}</button><p class="editor-note">${t('local')}</p>
      </form>
      <div class="studio-mobile-dock"><button type="button" class="pill soft" data-action="jump-preview">${t('demo')}</button><button type="button" class="pill black" data-action="jump-editor">${t('editor')}</button></div></main>`;
}
function profile(t,state,space) {
  return `<div class="profile-page"><header class="editor-bar wrap"><a href="#/app/spaces" class="text-link">${icon('back')}${t('spaces')}</a>${brand()}${demo(t)}</header><main class="wrap">${profileSurface(state.data[space],space,t)}
    <p class="disclaimer">${t('previewOnly')}</p></main></div>`;
}
export function view(page,state) {
  const t=translator(state.lang);
  const key=page?.key;
  if (!key) return `<main class="wrap missing"><h1>${t('missing')}</h1>${to('#/',t('toSite'),'pill red')}</main>`;
  if (key==='home'||key==='templates') return marketing(t,state,key==='home');
  if (key==='studio') return studio(t,state,page.space);
  if (key==='profile') return profile(t,state,page.space);
  return workspace(t,state,key,workspaceContent(t,state,key));
}

export function appearanceFields(t,d) {
  const optionLabels={
    profileTheme:['defaultStyle','light','dark','system'], accent:['defaultStyle','redColor','blueColor','violetColor','greenColor','goldColor','monoColor'],
    cover:['art','softCover','noCover'], corners:['rounded','square'], surface:['solid','glass']
  };
  const settings=Object.entries(designOptions).map(([key,values])=>`<fieldset><legend>${t(key)}</legend>
    ${key==='accent'?`<div class="color-grid" role="group" aria-label="${t('accent')}">${values.map((v,i)=>`<button type="button" data-pref="accent" data-value="${v}" aria-label="${t(optionLabels[key][i])}" title="${t(optionLabels[key][i])}" aria-pressed="${d[key]===v}"><span class="color-dot" data-color="${v}"></span></button>`).join('')}</div>`:
      `<div class="option-grid"><div class="option-buttons" role="group" aria-label="${t(key)}">${values.map((v,i)=>`<button type="button" data-pref="${key}" data-value="${v}" aria-pressed="${d[key]===v}">${t(optionLabels[key][i])}</button>`).join('')}</div></div>`}</fieldset>`).join('');
  return settings;
}
