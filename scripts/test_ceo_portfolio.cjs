/* Dependency-free brief-context and proposal inventory checks. */
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'../site/ceo'),src=fs.readFileSync(path.join(root,'assets/showcase.js'),'utf8');
const core=require(path.join(root,'assets/commercial-core.js'));
const expected={'iumrah':['iumrah','platform'],'iumrah-business':['iumrah Business','platform'],'kepler-engine':['Kepler Engine','platform'],'kelvin':['Kelvin Passwords','ai'],'spyder':['Spyder Chain','platform'],'spyder-messenger':['Spyder Messenger','app'],'spector':['Spector','app'],'showroom':['Auto Sale Umar','website']};
const prefixes={en:'Reference project: ',ru:'Проект-ориентир: ',uz:'Namuna loyiha: '};
let checks=0;
for(const [slug,[name,type]] of Object.entries(expected)){
 const field={value:''},brief={hidden:true,textContent:''},lang={addEventListener(k,fn){this[k]=fn}},doc={documentElement:{lang:'en'},body:{classList:{contains:()=>false}},querySelector:()=>lang,querySelectorAll:()=>[],getElementById:id=>({'project-type':field,'brief-context':brief})[id]};
 vm.runInNewContext(src,{window:{CommercialCore:core},document:doc,location:{search:'?project='+slug},URL,URLSearchParams});
 assert.equal(field.value,type);assert.equal(brief.hidden,false);
 for(const locale of Object.keys(prefixes)){doc.documentElement.lang=locale;lang.change();assert.equal(brief.textContent,prefixes[locale]+name);checks++}
 assert.ok(fs.existsSync(path.join(root,'projects',slug+'.html')));
}
for(const slug of ['unknown','constructor','__proto__']){
 const field={value:'audit'},brief={hidden:true,textContent:''};
 vm.runInNewContext(src,{window:{CommercialCore:core},document:{documentElement:{lang:'en'},body:{classList:{contains:()=>false}},querySelector:()=>({addEventListener(){}}),querySelectorAll:()=>[],getElementById:id=>({'project-type':field,'brief-context':brief})[id]},location:{search:'?project='+slug},URL,URLSearchParams});
 assert.equal(brief.hidden,true);assert.equal(field.value,'audit');checks++;
}
const C=require(path.join(root,'assets/proposal-core.js'));
assert.deepEqual([...C.projects].sort(),Object.keys(expected).sort());
const builder=fs.readFileSync(path.resolve(__dirname,'../tools/ceo-proposals/index.html'),'utf8');
for(const slug of C.projects)assert.ok(builder.includes('name="projects" value="'+slug+'"'));
console.log('PASS: '+checks+' localized reference / invalid route checks and 8 proposal builder references');
