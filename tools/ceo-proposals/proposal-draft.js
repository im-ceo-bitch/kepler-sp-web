/* Offline, untrusted sales draft import. No fetch, scripts, media, or publishing. */
(function(g){'use strict';
const MAX_BYTES=262144;
const scalars={company:100,title:150,summary:1800,website:1000,created:10,validUntil:10,price:180,terms:1200,exclusions:1200,metric:1000};
const arrays={findings:{max:8,fields:{title:160,observation:1000,impact:700,recommendation:1000,source:1000}},deliverables:{max:10,fields:{title:160,acceptance:700}},milestones:{max:8,fields:{title:160,duration:100,result:700}}};
const topKeys=['version','lang','service','projects','image',...Object.keys(scalars),...Object.keys(arrays)];
function plain(v,keys){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype||Object.keys(v).some(k=>!keys.includes(k)))throw Error('Unknown draft field');
}
function str(v,max){if(v===undefined)return '';if(typeof v!=='string'||v.length>max)throw Error('Invalid draft text');return v.trim()}
function url(v){if(!v)return '';const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password)throw Error('HTTPS source required');return u.href}
function date(v){if(!v)return '';if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw Error('Invalid date');return v}
function parse(raw,C){
 if(typeof raw!=='string'||new TextEncoder().encode(raw).length>MAX_BYTES)throw Error('Draft too large');
 const p=JSON.parse(raw);plain(p,topKeys);
 if(p.version!==1||!C.langs.includes(p.lang)||!C.services.includes(p.service)||p.image!==undefined&&p.image!==null)throw Error('Invalid draft');
 const q={version:1,lang:p.lang,service:p.service,image:null};
 for(const [key,max] of Object.entries(scalars))q[key]=str(p[key],max);
 q.website=url(q.website);q.created=date(q.created);q.validUntil=date(q.validUntil);
 if(q.created&&q.validUntil&&q.validUntil<q.created)throw Error('Validity before issue');
 for(const [key,{max,fields}] of Object.entries(arrays)){
  const rows=p[key]===undefined?[]:p[key];
  if(!Array.isArray(rows)||rows.length>max)throw Error('Invalid draft list');
  q[key]=rows.map(r=>{plain(r,Object.keys(fields));const out={};for(const [k,m] of Object.entries(fields))out[k]=str(r[k],m);if(key==='findings')out.source=url(out.source);return out});
 }
 const projects=p.projects===undefined?[]:p.projects;
 if(!Array.isArray(projects)||projects.length>C.projects.length||projects.some(x=>!C.projects.includes(x))||new Set(projects).size!==projects.length)throw Error('Invalid project list');
 q.projects=[...projects];return q;
}
function template(lang='en'){
 const p={version:1,lang:['en','ru','uz'].includes(lang)?lang:'en',service:'audit',image:null,projects:[]};
 for(const key of Object.keys(scalars))p[key]='';
 for(const [key,{fields}] of Object.entries(arrays))p[key]=[Object.fromEntries(Object.keys(fields).map(k=>[k,'']))];
 return p;
}
const api=Object.freeze({MAX_BYTES,parse,template});
if(typeof module!=='undefined')module.exports=api;else g.ProposalDraft=api;
})(globalThis);
