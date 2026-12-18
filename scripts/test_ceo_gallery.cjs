/* Dependency-free simulated DOM tests for lightbox navigation and accessibility. */
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../site/ceo/assets/showcase.js'),'utf8');
class Node{
 constructor(tag){this.tag=tag;this.events={};this.children=[];this.attrs={};this.textContent='';this.open=false;this.disabled=false;this.hidden=false;}
 append(...nodes){this.children.push(...nodes)}
 setAttribute(k,v){this.attrs[k]=v}
 addEventListener(k,f){(this.events[k]??=[]).push(f)}
 emit(k,data={}){for(const f of this.events[k]||[])f({target:this,button:0,preventDefault(){data.prevented=true},...data})}
 showModal(){this.open=true}
 close(){this.open=false;this.emit('close')}
 focus(){this.focused=true}
}
let anchors=Array.from({length:3},(_,i)=>{
 const a=new Node('a'),image={alt:'Alt '+i},figure={querySelector:s=>s==='figcaption strong'?{textContent:'Title '+i}:s==='.evidence-caption'?{textContent:'Caption '+i}:null};
 a.href='https://local.invalid/'+i+'.jpg';a.querySelector=()=>image;a.closest=()=>figure;return a;
});
const lang=new Node('select'),root={lang:'en'},body=new Node('body');body.classList={contains:()=>true};body.dataset={case:'unrelated'};
const document={documentElement:root,body,querySelector:()=>lang,querySelectorAll:s=>s==='.gallery-open'?anchors:[],getElementById:()=>null,createElement:t=>new Node(t)};
vm.runInNewContext(src,{document,location:{search:'',href:'https://local.invalid/'},URL,URLSearchParams,HTMLDialogElement:Node});
const dialog=body.children[0];assert.equal(dialog.tag,'dialog');assert.equal(dialog.attrs['aria-labelledby'],'experience-lightbox-title');
const [top,image,desc,bottom]=dialog.children;const [title,close]=top.children;const [position,controls]=bottom.children;const [prev,next]=controls.children;
anchors[0].emit('click');assert.equal(dialog.open,true);assert.equal(title.textContent,'Title 0');assert.equal(desc.textContent,'Caption 0');assert.equal(image.src,anchors[0].href);assert.equal(position.textContent,'1 / 3');assert.equal(prev.disabled,true);assert.equal(next.disabled,false);assert.equal(close.focused,true);
next.emit('click');assert.equal(position.textContent,'2 / 3');
dialog.emit('keydown',{key:'ArrowRight'});assert.equal(position.textContent,'3 / 3');assert.equal(next.disabled,true);
next.emit('click');assert.equal(position.textContent,'3 / 3');
dialog.emit('keydown',{key:'ArrowLeft'});assert.equal(position.textContent,'2 / 3');
lang.value='ru';lang.emit('change');assert.equal(close.textContent,'×');assert.equal(close.attrs['aria-label'],'Закрыть');assert.equal(prev.textContent,'←');assert.equal(prev.attrs['aria-label'],'Предыдущее изображение');assert.equal(next.attrs['aria-label'],'Следующее изображение');
close.emit('click');assert.equal(dialog.open,false);assert.equal(anchors[0].focused,true);
anchors[1].emit('click',{ctrlKey:true});assert.equal(dialog.open,false);
anchors[2].emit('click');assert.equal(position.textContent,'3 / 3');
console.log('PASS: lightbox source, captions, next/previous, keyboard boundaries, localization, focus restore and modified-click fallback');
