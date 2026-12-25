import { view } from './ui/views.mjs';
import { safeAddress } from './ui/design.mjs';
import { renderArt } from './ui/art.mjs';
import { languages, translator, initialLanguage } from './core/locale.mjs';
import { demoSpaces, templates, themes, previewPage, isHandle, validCard, designOptions, spaces } from './core/preview.mjs';

const root = document.getElementById('preview');
const state = {
  data: demoSpaces(), drafts: {}, selected: 'personal', filter: 0,
  lang: initialLanguage(navigator.languages ?? [navigator.language]), mode: 'system', showcase: null, previewType: 'site', previewDevice:'wide', kitState:'ready'
};
// Only preferences may survive a reload. Never persist form data or network state.
function prefer(name, values, requested) {
  let value = requested;
  try {
    const key = 'spyder.id.preview.' + name;
    if (values.includes(requested)) localStorage.setItem(key,requested);
    else value = localStorage.getItem(key);
  } catch { /* Private mode and file-based previews can disable storage. */ }
  if (values.includes(value)) state[name]=value;
}
prefer('mode',themes);
prefer('lang',languages);

let page;
function render({navigate=false, focus} = {}) {
  document.documentElement.dataset.theme = state.mode;
  document.documentElement.lang = state.lang;
  page = previewPage(location.hash, state.data);
  if (page?.key==='studio') {
    state.drafts[page.space] ??= {...state.data[page.space]};
  }
  root.innerHTML = view(page,state);
  renderArt(root);
  if (navigate) {
    const title = root.querySelector('h1');
    if (title) {
      title.tabIndex = -1;
      title.focus({preventScroll:true});
    }
    window.scrollTo(0,0);
  } else if (focus) root.querySelector(focus)?.focus({preventScroll:true});
}
window.addEventListener('hashchange', () => render({navigate: true}));
root.addEventListener('change', event => {
  const {id, value} = event.target;
  if (id==='lang') prefer('lang',languages,value);
  else if (id==='appearance') prefer('mode',themes,value);
  else return;
  render({focus:'#'+id});
});
root.addEventListener('click', event => {
  if (state.showcase && event.target.closest('.message a.pill')) {
    state.drafts.personal = {...(state.drafts.personal ?? state.data.personal), template: state.showcase};
  }
  const button = event.target.closest('button');
  if (!button) return;
  const { action, filter, step, template, card, theme, style, pref, value, preview, device, kitState } = button.dataset;
  if (action==='jump-preview' || action==='jump-editor') {
    const target=root.querySelector(action==='jump-preview'?'.studio-canvas':'#editor');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    return;
  }
  if (action==='show-dialog') {
    root.querySelector('#kit-dialog')?.showModal();
    return;
  }
  if (action==='close-dialog') {
    root.querySelector('#kit-dialog')?.close();
    return;
  }
  if (kitState && page?.key==='design' && ['ready','loading','empty','errorState','offline'].includes(kitState)) {
    state.kitState=kitState;
    render({focus: '[data-kit-state="'+kitState+'"]'});
    return;
  }
  if (page?.key==='studio' && pref && designOptions[pref]?.includes(value)) {
    state.drafts[page.space][pref]=value;
    render({focus:'[data-pref="'+pref+'"][data-value="'+value+'"]'});
    return;
  }
  if (page?.key==='studio' && ['site','card'].includes(preview)) {
    state.previewType=preview;
    render({focus: '.canvas-tools [data-preview="'+preview+'"]'});
    return;
  }
  if (page?.key==='studio' && ['wide','phone'].includes(device)) {
    state.previewDevice=device;
    render({focus: '[data-device="'+device+'"]'});
    return;
  }
  if (action==='flip') {
    const flipped = button.getAttribute('aria-pressed')==='true';
    button.classList.add('has-flipped');
    button.setAttribute('aria-pressed', String(!flipped));
    const details = button.querySelector('#card-details');
    details.textContent = flipped
      ? button.querySelector('.identity strong').textContent + ' · ' + button.querySelector('.identity span').textContent
      : button.querySelector('.reverse').textContent.trim();
    button.querySelector('.face').hidden = !flipped;
    button.querySelector('.reverse').hidden = flipped;
  } else if (step) {
    const current=state.showcase ?? state.data.personal.template;
    const i = (templates.indexOf(current)+Number(step)+templates.length)%templates.length;
    state.showcase = templates[i];
    render({focus: `[data-step="${step}"]`});
  } else if (filter) {
    state.filter = Number(filter);
    render({focus:`[data-filter="${filter}"]`});
  } else if (template) {
    const space=spaces.includes(button.dataset.space)?button.dataset.space:'personal';
    state.drafts[space] = {...(state.drafts[space] ?? state.data[space]),template};
    location.hash='/app/spaces/'+space+'/edit';
  } else if (card) {
    state.selected = card;
    if (page.key==='cards') render({focus: `[data-card="${card}"]`});
    else location.hash='/app/cards';
  } else if (theme) {
    prefer('mode', themes, theme);
    render({focus:`[data-theme="${theme}"]`});
  } else if (action==='reset') {
    state.data = demoSpaces();
    state.drafts = {};
    state.selected = 'personal';
    state.filter = 0;
    state.showcase = null;
    state.previewType = 'site';
    state.previewDevice = 'wide';
    render({focus:'[data-action="reset"]'});
    root.querySelector('#notice').textContent = translator(state.lang)('updated');
  } else if (style && page.key==='studio') {
    state.drafts[page.space].template = style;
    render({focus:`[data-style="${style}"]`});
  }
});
root.addEventListener('input', event => {
  const input = event.target;
  if (input.form?.id !== 'editor') return;
  const card = state.drafts[page.space];
  const name = input.name;
  if (name==='name') card.name = input.value;
  if (name==='handle') card.handle = input.value.toLowerCase().trim();
  if (name==='bio') card.bio=input.value;
  const live=root.querySelector('#live-preview');
  const title=card.name.trim() || '—';
  const address=safeAddress(card);
  const t=translator(state.lang);
  for (const node of live.querySelectorAll('.profile-heading h2,.identity strong')) node.textContent=title;
  for (const node of live.querySelectorAll('.profile-address,.identity span,.device-bar>span:last-child')) node.textContent=address;
  const identity=live.querySelector('.identity strong');
  identity?.classList.toggle('long',card.name.length>22);
  const description=live.querySelector('.profile-description p');
  if (description) description.textContent=card.bio?.trim() || t(page.space==='business'?'businessBio':'personalBio');
  const avatar=live.querySelector('.monogram');
  if (avatar) avatar.textContent=Array.from(title)[0];
  const tile=live.querySelector('.identity-tile>span');
  if (tile) {
    tile.firstChild.textContent=title;
    tile.querySelector('small').textContent=address;
  }
  const details=live.querySelector('#card-details');
  if (details && live.querySelector('.physical').getAttribute('aria-pressed')==='false') details.textContent=title+' · '+address;
  root.querySelector('#error').textContent='';
  input.removeAttribute('aria-invalid');
});
root.addEventListener('submit', event => {
  event.preventDefault();
  if (page.key!=='studio') return;
  const {space} = page;
  const card = state.drafts[space];
  const conflict = Object.entries(state.data).some(([id, other]) => id!==space && other.handle===card.handle);
  if (!validCard(card) || conflict) {
    const nameError = !card.name.trim() || card.name.length > 40;
    const addressError = !isHandle(card.handle) || conflict;
    const field = event.target.elements.namedItem(nameError?'name':addressError?'handle':'bio');
    root.querySelector('#error').textContent=translator(state.lang)(nameError?'nameError':addressError?'addressError':'invalidDesign');
    field.setAttribute('aria-invalid', 'true');
    field.focus();
    return;
  }
  state.data[space] = {...card, name:card.name.trim()};
  state.selected=space;
  if (space==='personal') state.showcase = null;
  delete state.drafts[space];
  location.hash='/app/cards';
});
render();
