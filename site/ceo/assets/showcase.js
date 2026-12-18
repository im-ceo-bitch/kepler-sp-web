(()=>{'use strict';
const languages=['en','ru','uz'],root=document.documentElement,lang=document.querySelector('#lang'),isCase=document.body.classList.contains('case-page');
const $=id=>document.getElementById(id); const l=()=>languages.includes(root.lang)?root.lang:'en';
const pick=(v)=>v[languages.indexOf(l())];
function updateLinks(){document.querySelectorAll('a[href]').forEach(a=>{const raw=a.getAttribute('href');if(!/^(?:\.\/projects\/[^/]+\.html|\.\.\/index\.html)(?:[?#]|$)/.test(raw)&&!(isCase&&/^\.\/[a-z-]+\.html(?:[?#]|$)/.test(raw)))return;const u=new URL(raw,'https://local.invalid/');u.searchParams.set('lang',l());a.setAttribute('href',raw.split(/[?#]/)[0]+'?'+u.searchParams.toString()+u.hash);});}
let redraw=()=>{};
function setLang(v){root.lang=languages.includes(v)?v:'en';lang.value=root.lang;document.querySelectorAll('[data-en][data-ru][data-uz]').forEach(el=>{el.textContent=el.dataset[root.lang]});try{localStorage.setItem('spyder-ceo-language',root.lang)}catch{};updateLinks();redraw();}
if(isCase){let saved='en';try{saved=localStorage.getItem('spyder-ceo-language')||'en'}catch{};const requested=new URLSearchParams(location.search).get('lang');setLang(languages.includes(requested)?requested:saved);lang.addEventListener('change',()=>{setLang(lang.value);try{const u=new URL(location.href);u.searchParams.set('lang',l());history.replaceState(null,'',u)}catch{}});}else{const core=window.CommercialCore,route=core.context(location.search);function context(){updateLinks();const el=$('brief-context');if(route.project&&el){el.hidden=false;el.textContent=core.localizedContext({...route,proposal:''},l()).join(' · ');}}if(route.service&&$('project-type'))$('project-type').value=route.service;context();lang.addEventListener('change',context);return;}
const currency=n=>new Intl.NumberFormat(l()==='ru'?'ru-RU':l()==='uz'?'uz-UZ':'en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n);
const atomic=s=>{const str=String(s).padStart(10,'0'),whole=BigInt(str.slice(0,-9));return whole.toLocaleString(l()==='ru'?'ru-RU':l()==='uz'?'uz-UZ':'en-US')+(l()==='en'?'.':',')+str.slice(-9)+' SPD'};
const type=document.body.dataset.case;
if(type==='iumrah'){redraw=()=>{const n=Number($('travellers').value),hotel={standard:420,comfort:650,premium:1100}[$('stay').value],guide=$('guide').value==='yes'?180:0,costs=[n*360,hotel*Math.ceil(n/2),120,guide];['flightCost','hotelCost','transferCost','guideCost'].forEach((id,i)=>$(id).textContent=currency(costs[i]));$('travelTotal').textContent=currency(costs.reduce((a,b)=>a+b,0));};['travellers','stay','guide'].forEach(id=>$(id).addEventListener('change',redraw));}
if(type==='kelvin'){const data={github:['GitHub',['Work code account','Рабочий аккаунт для кода','Ish kod akkaunti']],server:['Server API',['Demo infrastructure key','Пример ключа инфраструктуры','Infratuzilma kaliti namunasi']],mail:['Work email',['Demo work mailbox','Пример рабочей почты','Ish pochtasi namunasi']]};let current='github';redraw=()=>{$('vaultName').textContent=data[current][0];$('vaultDesc').textContent=pick(data[current][1]);};document.querySelectorAll('[data-record]').forEach(b=>b.addEventListener('click',()=>{current=b.dataset.record;document.querySelectorAll('[data-record]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));redraw();}));}
if(type==='spyder'){const bars=[...document.querySelectorAll('.reward-bar')];let active=bars[0];redraw=()=>{$('rewardYear').textContent=pick(['Year','Год','Yil'])+' '+active.dataset.year;$('rewardAmount').textContent=atomic(active.dataset.amount);bars.forEach(b=>{b.setAttribute('aria-pressed',String(b===active));b.setAttribute('aria-label',pick(['Year','Год','Yil'])+' '+b.dataset.year)});};bars.forEach(b=>b.addEventListener('click',()=>{active=b;redraw();}));}
if(type==='spector'){let light=true;redraw=()=>{$('tempDisplay').textContent=$('temp').value+'°';$('lightToggle').textContent=light?pick(['On','Вкл.','Yoqilgan']):pick(['Off','Выкл.','O‘chirilgan']);$('lightToggle').setAttribute('aria-pressed',String(light));$('cockpitLight').classList.toggle('off',!light);document.querySelector('.cockpit-display').classList.toggle('night',$('mode').value==='night');};$('temp').addEventListener('input',redraw);$('mode').addEventListener('change',redraw);$('lightToggle').addEventListener('click',()=>{light=!light;redraw()});}
if(type==='showroom'){let prepared=false;redraw=()=>{const v=$('vehicle'),name=v.selectedOptions[0].textContent,price=currency({sedan:32000,suv:41000,electric:29000}[v.value]);$('vehicleName').textContent=name;$('vehiclePrice').textContent=price;$('enquiryResult').hidden=!prepared;$('enquiryResult').textContent=pick(['Sample enquiry prepared: ','Пример заявки подготовлен: ','Namuna so‘rov tayyor: '])+name+' · '+price+'. '+pick(['Not sent.','Не отправлена.','Yuborilmadi.']);};$('vehicle').addEventListener('change',()=>{prepared=false;redraw()});$('enquiry').addEventListener('click',()=>{prepared=true;redraw()});}
redraw();
const gallery=[...document.querySelectorAll('.gallery-open')];
if(gallery.length&&typeof HTMLDialogElement!=='undefined'){
 const dialog=document.createElement('dialog');dialog.className='gallery-dialog experience-lightbox';dialog.setAttribute('aria-labelledby','experience-lightbox-title');
 const top=document.createElement('div');top.className='lightbox-top';const title=document.createElement('strong');title.className='lightbox-title';title.id='experience-lightbox-title';
 const close=document.createElement('button');close.type='button';close.className='demo-chip capsule capsule--secondary capsule--icon';top.append(title,close);
 const img=document.createElement('img');const desc=document.createElement('p');desc.className='lightbox-desc';
 const bottom=document.createElement('div');bottom.className='lightbox-bottom';const position=document.createElement('span');position.className='lightbox-position';position.setAttribute('aria-live','polite');
 const controls=document.createElement('div');controls.className='lightbox-next-prev';const prev=document.createElement('button'),next=document.createElement('button');
 [prev,next].forEach(b=>{b.type='button';b.className='demo-chip capsule capsule--secondary capsule--icon'});controls.append(prev,next);bottom.append(position,controls);dialog.append(top,img,desc,bottom);document.body.append(dialog);
 let opener=null,index=0;
 function update(){
  const a=gallery[index],figure=a.closest('figure'),image=a.querySelector('img');
  title.textContent=figure?.querySelector('figcaption strong')?.textContent||figure?.querySelector('figcaption')?.textContent||image.alt;
  desc.textContent=figure?.querySelector('.evidence-caption')?.textContent||'';
  img.src=a.href;img.alt=image.alt;position.textContent=(index+1)+' / '+gallery.length;
  prev.textContent='←';next.textContent='→';close.textContent='×';
  [[prev,pick(['Previous image','Предыдущее изображение','Oldingi rasm'])],[next,pick(['Next image','Следующее изображение','Keyingi rasm'])],[close,pick(['Close','Закрыть','Yopish'])]].forEach(([button,label])=>{button.setAttribute('aria-label',label);button.setAttribute('title',label)});
  prev.disabled=index===0;next.disabled=index===gallery.length-1;controls.hidden=gallery.length<2;
 }
 function move(delta){const target=index+delta;if(target<0||target>=gallery.length)return;index=target;update()}
 close.addEventListener('click',()=>dialog.close());prev.addEventListener('click',()=>move(-1));next.addEventListener('click',()=>move(1));
 dialog.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();move(e.key==='ArrowLeft'?-1:1)}});
 dialog.addEventListener('close',()=>opener?.focus());
 dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
 lang.addEventListener('change',()=>{if(dialog.open)update()});
 gallery.forEach((a,i)=>a.addEventListener('click',e=>{if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0||typeof dialog.showModal!=='function')return;e.preventDefault();opener=a;index=i;update();dialog.showModal();close.focus();}));
}
})();
