import { resolveRoute } from './routes.mjs';

// A finite set of in-memory fixtures. No public links, remote content or sessions.
export const templates = Object.freeze(['Obsidian','Atmosphere','Pure','Corporate','Creator','Executive']);
export const spaces = Object.freeze(['personal', 'business']);
export const themes = Object.freeze(['system', 'light', 'dark']);
// Presentation preferences are demo-only until the versioned backend contract is extended.
export const designOptions = Object.freeze({
  profileTheme: Object.freeze(['template','light','dark','system']),
  accent: Object.freeze(['template','red','blue','violet','green','gold','mono']),
  cover: Object.freeze(['art','soft','none']),
  corners: Object.freeze(['rounded','square']),
  surface: Object.freeze(['solid','glass'])
});
export function designOf(card) {
  return Object.fromEntries(Object.entries(designOptions).map(([key,values]) =>
    [key,values.includes(card[key]) ? card[key] : values[0]]));
}
export function demoSpaces() {
  return {
    personal: { name: 'Aziz Kodirov', handle: 'aziz', template: 'Executive', bio: '', ...designOf({}) },
    business: { name: 'Umar Auto', handle: 'umar', template: 'Corporate', bio: '', ...designOf({}) }
  };
}
export function isHandle(value) {
  return typeof value === 'string' && !/[^a-z0-9-]/.test(value) &&
    resolveRoute('https://id.spyder.ac/@' + value)?.id === '15';
}
export function validCard(value) {
  return typeof value?.name === 'string' && value.name.trim().length > 0 && value.name.length <= 40 &&
    isHandle(value.handle) && templates.includes(value.template) &&
    (value.bio === undefined || (typeof value.bio === 'string' && value.bio.length <= 160)) &&
    Object.entries(designOptions).every(([key,list])=>value[key] === undefined || list.includes(value[key]));
}
export function displayURL(card) {
  return card.handle + '.spyder.ac';
}
// Only a small explicit set of page types has local views in this block.
// The route registry also describes later releases, without exposing placeholders.
export function previewPage(hash, data) {
  const path = hash.slice(1) || '/';
  if (!path.startsWith('/') || /[?#]/.test(path)) return null;
  if (path==='/design') return {key:'design'}; // Local component laboratory, not a production route.
  const route = resolveRoute('https://id.spyder.ac' + path);
  if (!route) return null;
  const {key,params} = route;
  if (key === 'studio' && !spaces.includes(params.spaceId)) return null;
  if (key === 'profile') {
    const match = spaces.find(id => data[id].handle === params.handle);
    if (!match || params.spaceSlug) return null;
    return {key, space: match};
  }
  if (!['home','templates','dashboard','spaces','cards','business','settings','studio'].includes(key)) return null;
  return { key, space: params.spaceId };
}
