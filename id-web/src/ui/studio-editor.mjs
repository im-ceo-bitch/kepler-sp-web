import { sectionKinds, colorToken } from '../core/studio.mjs';
import { escapeStudio, photoHTML } from './studio-render.mjs';
import { icon } from './icons.mjs';
const e=escapeStudio;
const action=(name,label,id='',disabled=false)=>`<button type="button" class="studio-action" data-studio-act="${name}" data-studio-id="${e(id)}" ${disabled?'disabled':''}>${e(label)}</button>`;
const field=(t,i,s,key,label,limit,type='text')=>`<label>${t(label)}<input type="${type}" data-section-index="${i}" data-section-field="${key}" maxlength="${limit}" value="${e(s[key])}"></label>`;
const area=(t,i,s)=>`<label>${t('bio')}<textarea rows="3" maxlength="600" data-section-index="${i}" data-section-field="description">${e(s.description)}</textarea></label>`;
function imageField(card,t,id,label,image) {
  const photo=photoHTML(card,image,'upload-sample');
  return `<div class="studio-image-field"><div class="upload-thumb">${photo||'<span>'+icon('add')+'</span>'}</div>
    <div><strong>${t(label)}</strong><label class="photo-select">${photo?t('replacePhoto'):t('choosePhoto')}
      <input type="file" accept="image/jpeg,image/png,image/webp" data-photo-target="${id}" aria-label="${t(label)}"></label>
      ${photo?action('clear-photo',t('removePhoto'),id):''}</div></div>`;
}
export function studioAppearance(card,t){
  const s=card.studio;
  if(!s)return '';
  return `<div class="studio-photo-block"><h2>${t('siteImages')}</h2>
    ${imageField(card,t,'avatar','avatarPhoto',s.avatar)}
    ${imageField(card,t,'coverImage','coverPhoto',s.coverImage)}
    ${imageField(card,t,'backgroundImage','wallpaperPhoto',s.backgroundImage)}
    <label class="blur-row">${t('wallpaperBlur')} <output id="blur-value">${s.blur} px</output><input type="range" min="0" max="24" step="1" value="${s.blur}" data-studio-field="blur"></label>
    <p class="studio-help">${t('photoHelp')}</p>
  </div><div class="studio-photo-block"><h2>${t('customColors')}</h2>
    ${[['primaryColor','primaryColor','#111111'],['accentColor','accentColor','#d92d2b']].map(([key,label,base])=>
    `<div class="custom-color"><label>${t(label)}<input type="color" aria-label="${t(label)}" data-studio-field="${key}" value="${colorToken(s[key])?s[key]:base}"></label>
      <span data-color-label="${key}">${e(s[key]||t('templateColor'))}</span>${action('reset-color',t('resetColor'),key,!s[key])}</div>`).join('')}
  </div>`;
}
export function studioContent(card,t){
  const s=card.studio;
  if(!s)return '';
  return `<section class="studio-photo-block"><h2>${t('pageContent')}</h2>
    <label class="tick"><input type="checkbox" data-studio-field="showBio" ${s.showBio?'checked':''}>${t('showBio')}</label>
    <label class="tick"><input type="checkbox" data-studio-field="showContacts" ${s.showContacts?'checked':''}>${t('showContacts')}</label>
    <p class="studio-help">${t('hideNote')}</p>
    <div class="section-list">${s.sections.map((item,i)=>`<fieldset class="studio-item" data-item="${i}">
      <div class="section-top"><strong>${e(t('section'+item.kind))}</strong><div class="section-tools">
        ${action('up', '↑ '+t('moveUp'),i,i===0)}${action('down','↓ '+t('moveDown'),i,i===s.sections.length-1)}${action('remove-section',t('removeSection'),i)}
      </div></div>
      ${field(t,i,item,'title',item.kind==='person'?'name':'sectionTitle',120)}
      ${item.kind==='person'?field(t,i,item,'role','role',80):''}
      ${area(t,i,item)}
      ${item.kind==='link'?field(t,i,item,'url','webAddress',500,'url'):''}
      ${['person','contact'].includes(item.kind)?field(t,i,item,'phone','phone',16,'tel')+field(t,i,item,'email','email',254,'email'):''}
      ${['person','photo'].includes(item.kind)?imageField(card,t,'section-'+i,'sectionPhoto',item.image):''}
    </fieldset>`).join('')}</div>
    <div class="add-section"><label>${t('addSection')}<select id="new-section-kind" aria-label="${t('addSection')}">
    ${sectionKinds.map(k=>`<option value="${k}">${t('section'+k)}</option>`).join('')}</select></label>
    ${action('add-section','+ '+t('addSection'),'new',s.sections.length>=16)}</div>
    <p class="studio-help">${s.sections.length}/16 · ${t('reorderHelp')}</p>
  </section>`;
}
