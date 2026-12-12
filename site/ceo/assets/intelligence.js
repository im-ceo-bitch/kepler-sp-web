(()=>{'use strict';
const root=document.querySelector('#comparisons');if(!root)return;
const topics=[...root.querySelectorAll('[data-topic]')],panels=[...root.querySelectorAll('[data-intel]')],focuses=[...root.querySelectorAll('[data-focus]')],select=root.querySelector('#intel-topic');
const allowed=new Set(topics.map(b=>b.dataset.topic)),allowedFocus=new Set(focuses.map(b=>b.dataset.focus));
let topic='identity',focus='all';
function syncURL(){try{const u=new URL(location.href);u.searchParams.set('compare',topic);if(focus==='all')u.searchParams.delete('criterion');else u.searchParams.set('criterion',focus);history.replaceState(null,'',u)}catch{}}
function redraw(){for(const b of topics)b.setAttribute('aria-pressed',String(b.dataset.topic===topic));select.value=topic;for(const p of panels){p.hidden=p.dataset.intel!==topic;for(const row of p.querySelectorAll('[data-dimension]'))row.hidden=focus!=='all'&&row.dataset.dimension!==focus}for(const b of focuses)b.setAttribute('aria-pressed',String(b.dataset.focus===focus));}
function fromURL(){const p=new URLSearchParams(location.search);topic=allowed.has(p.get('compare'))?p.get('compare'):'identity';focus=allowedFocus.has(p.get('criterion'))?p.get('criterion'):'all';redraw()}
fromURL();window.addEventListener('popstate',fromURL);
for(const b of topics)b.addEventListener('click',()=>{topic=b.dataset.topic;redraw();syncURL()});select.addEventListener('change',()=>{if(allowed.has(select.value)){topic=select.value;redraw();syncURL()}});
for(const b of focuses)b.addEventListener('click',()=>{focus=b.dataset.focus;redraw();syncURL()});
// Add the selected comparison to the existing local brief without storing or sending personal data.
const lang=document.querySelector('#lang'),context=document.querySelector('#brief-context');
function briefContext(){const p=new URLSearchParams(location.search);if(!p.has('project')||!allowed.has(p.get('compare'))||!context)return;const b=topics.find(x=>x.dataset.topic===p.get('compare'));if(!b)return;const label=b.querySelector('span').textContent;const l=document.documentElement.lang;const title={en:'Comparison reference: ',ru:'Сравнение-ориентир: ',uz:'Taqqoslash namunasi: '}[l]||'Comparison reference: ';context.hidden=false;context.textContent=title+label;}
briefContext();lang?.addEventListener('change',briefContext);
// Keep existing lang on conversion links so copied links stay localized.
function links(){for(const a of root.querySelectorAll('.intel-cta')){const u=new URL(a.getAttribute('href'),'https://local.invalid/');u.searchParams.set('lang',document.documentElement.lang);a.setAttribute('href','?'+u.searchParams.toString()+u.hash)}}links();lang?.addEventListener('change',links);
})();
