import { mediaURL, safeHTTPS, colorToken, contrastInk } from '../core/studio.mjs';
import { icon } from './icons.mjs';

export const escapeStudio=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
export function photoHTML(card,id,cls='',alt='') {
  const src=mediaURL(card,id);
  return src?'<img class="'+cls+'" src="'+escapeStudio(src)+'" alt="'+escapeStudio(alt)+'" decoding="async">':'';
}
export function studioAttrs(card) {
  const s=card.studio;
  if(!s)return '';
  return (colorToken(s.primaryColor)?' data-primary-color="'+s.primaryColor+'"':'')+
    (colorToken(s.accentColor)?' data-accent-color="'+s.accentColor+'"':'')+
    (mediaURL(card,s.backgroundImage)?' data-wallpaper="true" data-wallpaper-blur="'+Number(s.blur||0)+'"':'')+
    (mediaURL(card,s.coverImage)&&card.cover!=='none'?' data-photo-cover="true"':'');
}
export function studioContacts(s,preview) {
  const contacts=[];
  if(/^\+[1-9][0-9]{6,14}$/.test(s.phone))contacts.push(['tel:',s.phone]);
  if(/^[a-z0-9_+.\-]+@[a-z0-9.\-]+$/i.test(s.email))contacts.push(['mailto:',s.email]);
  return contacts.map(([scheme,value])=>preview?'<span class="contact-line">'+escapeStudio(value)+'</span>':
    '<a class="contact-line" href="'+scheme+escapeStudio(value)+'">'+escapeStudio(value)+icon('open')+'</a>').join('');
}
export function sectionsHTML(card,t,preview) {
  const e=escapeStudio;
  return (card.studio?.sections||[]).map((s,index)=>{
    const title=e(s.title)||e(t('section'+s.kind));
    const desc=s.description?'<p class="section-description">'+e(s.description)+'</p>':'';
    const image=photoHTML(card,s.image,s.kind==='person'?'staff-avatar':'section-photo',s.kind==='photo'?s.title:'');
    let inner='';
    if(s.kind==='person'){
      inner='<div class="staff-head">'+(image||'<span class="staff-monogram">'+e(Array.from(s.title.trim())[0]||'—')+'</span>')+
        '<div><h2>'+title+'</h2>'+(s.role?'<p class="staff-role">'+e(s.role)+'</p>':'')+'</div></div>'+desc+studioContacts(s,preview);
    } else if(s.kind==='photo')inner=image+'<h2>'+title+'</h2>'+desc;
    else if(s.kind==='link')inner='<h2>'+title+'</h2>'+desc+(safeHTTPS(s.url)?(preview?'<span class="section-link">'+e(s.url)+icon('open')+'</span>':'<a class="section-link" href="'+e(s.url)+'" target="_blank" rel="noopener noreferrer">'+e(t('openLink'))+icon('open')+'</a>'):'');
    else inner='<h2>'+title+'</h2>'+desc+(s.kind==='contact'?studioContacts(s,preview):'');
    return '<section class="profile-tile studio-section" data-section-kind="'+e(s.kind)+'" data-section-order="'+index+'">'+inner+'</section>';
  }).join('');
}
export function applyStudioColors(root){
  for(const node of root.querySelectorAll('.profile-surface[data-primary-color],.profile-surface[data-accent-color],.profile-surface[data-wallpaper-blur]')){
    const {primaryColor,accentColor,wallpaperBlur}=node.dataset;
    if(colorToken(primaryColor)){
      const ink=contrastInk(primaryColor),light=ink==='#000000';
      for(const [key,value] of Object.entries({'bg':primaryColor,'panel':light?'#ffffff':'#18181a','ink':ink,'muted':light?'#353535':'#dedede','line':light?'#d0d0d0':'#505054','glass':light?'#fffffff0':'#18181af0'}))node.style.setProperty('--p-'+key,value);
      node.style.colorScheme=light?'light':'dark';
    }
    if(colorToken(accentColor)){node.style.setProperty('--p-accent',accentColor);node.style.setProperty('--p-on',contrastInk(accentColor));}
    if(Number.isInteger(+wallpaperBlur)&&+wallpaperBlur>=0&&+wallpaperBlur<=24)node.style.setProperty('--photo-blur',wallpaperBlur+'px');
  }
}
