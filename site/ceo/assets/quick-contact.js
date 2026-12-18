(()=>{'use strict';
const $=id=>document.getElementById(id),form=$('quick-contact'),C=window.CommercialCore;
if(!form||!C)return;
const kind=$('quick-service'),note=$('quick-note'),preview=$('quick-preview'),feedback=$('quick-feedback'),locale=()=>document.documentElement.lang;
const ctx=C.context(location.search),tr=(a,b,c)=>({en:a,ru:b,uz:c})[locale()]||a;
const config=window.SPYDER_CEO_CONVERSION||{};
function update(){
 const lines=C.localizedContext(ctx,locale());
 $('quick-context').textContent=lines.join(' · ');$('quick-context').hidden=!lines.length;
 preview.value=C.message(ctx,locale(),kind.value?kind.selectedOptions[0]?.textContent:'',note.value);
}
function status(s){feedback.textContent=s}
function showPreview(){
 $('quick-draft').open=true;preview.focus();preview.select();
}
async function copy(){
 update();try{await navigator.clipboard.writeText(preview.value);return true}
 catch{showPreview();status(tr('Automatic copy is unavailable. Copy the selected draft manually.','Автоматическое копирование недоступно. Скопируйте выделенный черновик вручную.','Avtomatik nusxa mavjud emas. Belgilangan qoralamani qo‘lda nusxalang.'));return false}
}
kind.value=ctx.service;update();for(const id of ['quick-whatsapp','quick-telegram','quick-copy'])$(id).disabled=false;
form.addEventListener('submit',e=>e.preventDefault());
form.addEventListener('input',()=>{update();status('')});
$('lang').addEventListener('change',()=>{update();status('')});
$('quick-whatsapp').addEventListener('click',()=>{
 update();const url=C.whatsapp(config.whatsapp,preview.value);
 if(!url){showPreview();status(tr('The draft is too long or the channel is unavailable. Copy it and use a direct contact.','Черновик слишком длинный или канал недоступен. Скопируйте его и используйте прямой контакт.','Qoralama uzun yoki kanal mavjud emas. Uni nusxalab, bevosita aloqa qiling.'));return}
 window.open(url,'_blank','noopener,noreferrer');
 status(tr('Review the draft in WhatsApp and send it yourself.','Проверьте черновик в WhatsApp и отправьте сами.','WhatsApp’da qoralamani tekshirib, o‘zingiz yuboring.'));
});
$('quick-copy').addEventListener('click',async()=>{
 if(await copy())status(tr('Draft copied.','Черновик скопирован.','Qoralama nusxalandi.'));
});
$('quick-telegram').addEventListener('click',async()=>{
 const url=C.telegram(config.telegram);if(!url){status(tr('Telegram is unavailable. Use a direct contact.','Telegram недоступен. Используйте прямой контакт.','Telegram mavjud emas. Bevosita aloqa qiling.'));return}
 if(await copy()){status(tr('Paste the copied draft into Telegram and send it yourself.','Вставьте скопированный черновик в Telegram и отправьте сами.','Nusxalangan qoralamani Telegram’ga joylang va o‘zingiz yuboring.'));location.assign(url)}
});
$('quick-to-brief').addEventListener('click',e=>{
 if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==undefined&&e.button!==0)return;
 const full=$('project-note'),merged=C.mergeNote(full.value,note.value,full.maxLength);
 if(!merged.ok){e.preventDefault();showPreview();status(tr('The full brief already has a long description. Copy the draft manually without losing that text.','В полном брифе уже есть длинное описание. Скопируйте черновик вручную, не теряя этот текст.','To‘liq brifda uzun tavsif bor. Matnni yo‘qotmasdan qoralamani qo‘lda nusxalang.'));return}
 if(C.services.includes(kind.value))$('project-type').value=kind.value;
 full.value=merged.value;
 document.dispatchEvent(new Event('ceo:quick-brief'));
});
window.addEventListener('pagehide',()=>{form.reset();kind.value=ctx.service;note.value='';$('quick-draft').open=false;status('');update()});
})();
