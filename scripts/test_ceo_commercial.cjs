const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const C=require('../site/ceo/assets/commercial-core.js'),P=require('../site/ceo/assets/proposal-core.js'),D=require('../tools/ceo-proposals/proposal-draft.js');
const id='b'.repeat(32),locales=['en','ru','uz'];
const sample=()=>({version:1,lang:'ru',company:'TEST COMPANY — NOT REAL',title:'Test proposal',summary:'Test summary',website:'https://example.com',created:'2026-12-18',validUntil:'2027-01-01',service:'website',findings:[{title:'Test',observation:'Observed example',impact:'Hypothesis',recommendation:'Recommendation',source:'https://example.com'}],deliverables:[{title:'Scope',acceptance:'Criterion'}],milestones:[{title:'Milestone',duration:'TBD',result:'Result'}],price:'TBD',terms:'TBD',exclusions:'',metric:'TBD',projects:['showroom'],image:null});
test('all eight reference projects and service precedence in three languages',()=>{
 for(const [slug,[name,service]] of Object.entries(C.projects)){
  const ctx=C.context('?project='+slug);
  assert.equal(ctx.project,slug);assert.equal(ctx.service,service);
  assert.equal(C.context('?project='+slug+'&service=audit').service,'audit');
  for(const lang of locales){assert.ok(C.message(ctx,lang,'Scope','Note').includes(name));assert.ok(C.message(ctx,lang,'Scope','Note').includes('Note'))}
 }
 assert.deepEqual(Object.keys(C.projects).sort(),[...P.projects].sort());
 assert.deepEqual([...C.services],[...P.services]);
});
test('invalid/hostile project, comparison, proposal and service values rejected',()=>{
 for(const value of ['constructor','__proto__','../private','<script>','unknown']){
  assert.deepEqual(C.context('?project='+encodeURIComponent(value)+'&service='+encodeURIComponent(value)+'&proposal='+encodeURIComponent(value)+'&compare='+encodeURIComponent(value)),{project:'',service:'',proposal:'',comparison:''});
 }
 assert.equal(C.context('?compare=travel').comparison,'');
 assert.equal(C.context('?project=iumrah&compare=travel&proposal='+id).comparison,'travel');
 const context=C.context('?project=iumrah&compare=travel&proposal='+id+'&service=redesign');
 for(const lang of locales){const m=C.message(context,lang,'Test','Task');assert.ok(m.includes('iumrah'));assert.ok(m.includes(id));assert.equal(C.localizedContext(context,lang).length,3)}
});
test('WhatsApp encodes draft and bounds URL; Telegram accepts only public username',()=>{
 const message='Привет &? # <script> 😃';
 const u=new URL(C.whatsapp('998508898845',message));
 assert.equal(u.host,'wa.me');assert.equal(u.pathname,'/998508898845');assert.equal(u.searchParams.get('text'),message);
 assert.equal(C.whatsapp('9985/abc',message),'');
 assert.equal(C.whatsapp('998508898845','界'.repeat(2000)),'');
 assert.doesNotThrow(()=>C.whatsapp('998508898845','\ud800'));
 assert.equal(C.telegram('SaudiClub966'),'https://t.me/SaudiClub966');
 assert.equal(C.telegram('https://evil.example/'),'');
});
test('transfer preserves existing full brief text, avoids duplicate and rejects overflow',()=>{
 assert.deepEqual(C.mergeNote('Existing','New'),{ok:true,value:'Existing\n\nNew'});
 assert.deepEqual(C.mergeNote('Existing\n\nNew','New'),{ok:true,value:'Existing\n\nNew'});
 assert.deepEqual(C.mergeNote('Already','  '),{ok:true,value:'Already'});
 assert.deepEqual(C.mergeNote('x'.repeat(3000),'New'),{ok:false,value:'x'.repeat(3000)});
});
test('empty draft template editable but cannot be encrypted until completed',()=>{
 for(const lang of locales){const q=D.parse(JSON.stringify(D.template(lang)),P);assert.equal(q.lang,lang);assert.equal(q.company,'');assert.equal(q.findings.length,1);assert.throws(()=>P.validate(q))}
});
test('complete imported draft round-trips through existing authenticated encryption',async()=>{
 for(const lang of locales){const draft=D.parse(JSON.stringify({...sample(),lang}),P);const expected=P.validate(draft);const sealed=await P.seal(draft);assert.deepEqual(await P.open(sealed.envelope,sealed.key,sealed.envelope.id),expected);assert.ok(!JSON.stringify(sealed.envelope).includes('TEST COMPANY'))}
});
test('draft importer rejects oversize, invalid keys, URLs, dates, data, projects and duplicate projects',()=>{
 for(const bad of [
  {version:2},{lang:'bad'},{service:'unknown'},{company:'A'.repeat(101)},{image:{data:'abc'}},{website:'http://example.com'},
  {website:'https://user:password@example.com'},{created:'2026-02-30'},{validUntil:'2026-01-01'},
  {projects:['../secret']},{projects:['showroom','showroom']},{findings:Array(9).fill({})},
  {findings:[{source:'javascript:alert(1)'}]},{findings:[{unexpected:'x'}]},{extra:'anything'}
 ])assert.throws(()=>D.parse(JSON.stringify({...sample(),...bad}),P),JSON.stringify(bad));
 assert.throws(()=>D.parse(' '.repeat(D.MAX_BYTES+1),P));
 assert.throws(()=>D.parse('{"version":1,"lang":"en","service":"audit","__proto__":{}}',P));
 assert.equal(D.parse(JSON.stringify({...sample(),title:'<script>alert(1)</script>'}),P).title,'<script>alert(1)</script>');
});
class Node {
 constructor(){this.events={};this.children=[];this.value='';this.hidden=false;this.textContent='';this.disabled=false;this.style={};this.maxLength=3000}
 addEventListener(k,f){(this.events[k]??=[]).push(f)}
 async emit(k,event={}){for(const f of this.events[k]||[])await f({preventDefault(){event.prevented=true},...event})}
 focus(){this.focused=true}select(){this.selected=true}
 append(...n){this.children.push(...n)}replaceChildren(...n){this.children=n}
}
function harness({copyFails=false,search='?project=showroom&service=redesign&proposal='+id}={}){
 const ids=['quick-contact','quick-service','quick-note','quick-preview','quick-feedback','quick-context','quick-draft','quick-whatsapp','quick-telegram','quick-copy','quick-to-brief','lang','project-note','project-type'];
 const n=Object.fromEntries(ids.map(k=>[k,new Node()]));
 n['quick-service'].selectedOptions=[{textContent:'UI / UX Redesign'}];
 n['quick-contact'].reset=()=>{n['quick-note'].value='';n['quick-service'].value=''};
 let opened=[],copied=[],assigned=[],dispatched=[];
 const window=new Node(),document=new Node();
 window.CommercialCore=C;window.SPYDER_CEO_CONVERSION={whatsapp:'998508898845',telegram:'SaudiClub966'};window.open=(...args)=>opened.push(args);
 document.documentElement={lang:'en'};document.getElementById=k=>n[k];document.dispatchEvent=e=>dispatched.push(e.type);
 const location={search,assign:u=>assigned.push(u)},navigator={clipboard:{async writeText(t){if(copyFails)throw Error('clipboard denied');copied.push(t)}}};
 const source=fs.readFileSync(path.join(__dirname,'../site/ceo/assets/quick-contact.js'),'utf8');
 vm.runInNewContext(source,{window,document,location,navigator,Event:class{constructor(type){this.type=type}}});
 return {n,document,window,opened,copied,assigned,dispatched};
}
test('quick contact context, language, WhatsApp draft, Telegram copy/route and clearing',async()=>{
 const h=harness(),n=h.n;
 assert.equal(n['quick-service'].value,'redesign');assert.ok(n['quick-context'].textContent.includes('Auto Sale Umar'));assert.ok(n['quick-context'].textContent.includes(id));
 n['quick-note'].value='My request';await n['quick-contact'].emit('input');
 assert.ok(n['quick-preview'].value.includes('My request'));assert.equal(h.opened.length,0);
 await n['quick-whatsapp'].emit('click');assert.equal(h.opened.length,1);assert.equal(new URL(h.opened[0][0]).searchParams.get('text'),n['quick-preview'].value);
 assert.deepEqual(h.opened[0].slice(1),['_blank','noopener,noreferrer']);
 h.document.documentElement.lang='ru';await n.lang.emit('change');assert.ok(n['quick-preview'].value.includes('Проект-ориентир'));
 await n['quick-copy'].emit('click');assert.equal(h.copied[0],n['quick-preview'].value);
 await n['quick-telegram'].emit('click');assert.deepEqual(h.assigned,['https://t.me/SaudiClub966']);
 n['project-note'].value='Previous';await n['quick-to-brief'].emit('click');
 assert.equal(n['project-type'].value,'redesign');assert.equal(n['project-note'].value,'Previous\n\nMy request');assert.deepEqual(h.dispatched,['ceo:quick-brief']);
 await h.window.emit('pagehide');assert.equal(n['quick-note'].value,'');assert.ok(!n['quick-preview'].value.includes('My request'));assert.equal(n['quick-service'].value,'redesign');
});
test('clipboard denied selects local draft and does not navigate; overflow preserves detailed note',async()=>{
 const h=harness({copyFails:true}),n=h.n;
 n['quick-note'].value='Detail';await n['quick-telegram'].emit('click');
 assert.equal(h.assigned.length,0);assert.equal(n['quick-draft'].open,true);assert.equal(n['quick-preview'].selected,true);
 n['project-note'].value='x'.repeat(3000);let event={};await n['quick-to-brief'].emit('click',event);
 assert.equal(event.prevented,true);assert.equal(n['project-note'].value.length,3000);assert.equal(h.dispatched.length,0);
});
test('rendered proposal routes carry only service, locale and opaque reference, never client identity',()=>{
 const document={createElement:()=>new Node()},globalThis={};
 const scope={document,globalThis,ProposalCore:P,window:{print(){}},navigator:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../site/ceo/assets/proposal-render.js'),'utf8'),scope);
 const root=new Node(),render=scope.globalThis.ProposalRender.render;
 render(root,sample(),{id,base:'../'});
 function walk(n){return [n,...n.children.flatMap(walk)]}
 const links=walk(root).filter(n=>typeof n.href==='string');
 for(const fragment of ['#quick-contact','#brief-builder']){
  const a=links.find(n=>n.href.endsWith(fragment));assert.ok(a);const url=new URL(a.href,'https://ceo.spyder.ac/proposal/');
  assert.equal(url.searchParams.get('proposal'),id);assert.equal(url.searchParams.get('service'),'website');assert.equal(url.searchParams.get('lang'),'ru');
  assert.deepEqual([...url.searchParams.keys()].sort(),['lang','proposal','service']);
  assert.ok(!a.href.includes('TEST COMPANY'));
 }
 const demo=new Node();render(demo,sample(),{id,demo:true,base:'../'});assert.ok(walk(demo).filter(n=>n.href?.endsWith('#quick-contact')).every(n=>!n.href.includes('proposal=')));
});
function studioHarness(){
 class StudioNode extends Node{
  constructor(tag='div'){super();this.tag=tag;this.dataset={};this.files=[];this.checked=false;}
  get lastElementChild(){return this.children.at(-1)}
  querySelectorAll(selector){const all=[];function walk(n){for(const c of n.children)if(c instanceof StudioNode){all.push(c);walk(c)}}walk(this);return all.filter(c=>selector==='[data-field]'?!!c.dataset.field:false)}
 }
 const ids=['builder','findings','deliverables','milestones','output','filename','share-link','fallback-link','access-key','preview','export-feedback','created','validUntil','builder-feedback','lang','seal-btn','preview-btn','mockup','caption','reset-btn','download-proposal','download-deployment','draft-file','import-draft','import-feedback','download-draft-template','company','title','summary','website','service','price','terms','exclusions','metric'];
 const n=Object.fromEntries(ids.map(k=>[k,new StudioNode()]));
 const projects=P.projects.map(value=>Object.assign(new StudioNode('input'),{value,checked:false}));
 n.builder.reset=()=>{for(const k of ['company','title','summary','website','created','validUntil','price','terms','exclusions','metric','caption'])n[k].value='';for(const p of projects)p.checked=false;n.service.value='audit'};
 n.builder.querySelectorAll=selector=>selector==='[name=projects]'?projects:selector==='[name=projects]:checked'?projects.filter(x=>x.checked):[];
 const doc={documentElement:{lang:'en'},getElementById:k=>n[k],createElement:t=>new StudioNode(t),querySelectorAll:()=>[]};
 const window=new StudioNode();
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../tools/ceo-proposals/builder.js'),'utf8'),{document:doc,window,ProposalCore:P,ProposalDraft:D,ProposalRender:{},Date,globalThis:{},Object,URL,Blob});
 return {n,projects,doc,window};
}
test('studio controller imports into editable fields and preserves draft on rejected input',async()=>{
 const h=studioHarness(),n=h.n;
 const f=raw=>({size:Buffer.byteLength(raw),text:async()=>raw});
 const raw=JSON.stringify(sample());n['draft-file'].files=[f(raw)];
 await n['import-draft'].onclick();
 assert.equal(n.company.value,sample().company);assert.equal(n.service.value,'website');assert.equal(h.doc.documentElement.lang,'ru');
 assert.equal(n.findings.children.length,1);assert.equal(n.findings.lastElementChild.querySelectorAll('[data-field]').find(x=>x.dataset.field==='observation').value,'Observed example');
 assert.deepEqual(h.projects.filter(x=>x.checked).map(x=>x.value),['showroom']);assert.equal(n.output.hidden,true);
 assert.ok(n['import-feedback'].textContent.includes('Черновик загружен'));
 n['draft-file'].files=[f('{"version":99}')];await n['import-draft'].onclick();
 assert.equal(n.company.value,sample().company);assert.ok(n['import-feedback'].textContent.includes('не заменено'));
 await h.window.emit('pagehide');assert.equal(n.company.value,'');assert.equal(n['draft-file'].value,'');
});
