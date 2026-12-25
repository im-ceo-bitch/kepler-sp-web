import { drawArt } from './art.mjs';
import { encodeAnimation, encodeWebPAnimation, webCodecsAvailable } from '../core/video.mjs';
import { colorToken, contrastInk, mediaURL } from '../core/studio.mjs';
import { chooseTemplate, qrFor, formatFor, socialSizes, printPDF, localOrigin } from '../core/cards.mjs';

const styles={
  Executive:['#101010','#350b10','#ef343a'],
  Obsidian:['#0b0b0c','#414144','#9ea1a8'],
  Pure:['#f1ede7','#fdfcfc','#88796a'],
  Corporate:['#102345','#254979','#6cb5f2'],
  Atmosphere:['#4c397e','#7766bd','#e6bbf4'],
  Creator:['#661838','#c53943','#ffc77a']
};
const accents={red:'#e83c38',blue:'#338aff',violet:'#9972e7',green:'#32926d',gold:'#cfac70',mono:'#939398'};
const font='-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';
const clean=value=>String(value??'').replace(/[\r\n\t]+/g,' ').trim();
function canvas(w,h){const el=document.createElement('canvas');el.width=w;el.height=h;return el;}
function image(src) {
  if(!src)return Promise.resolve(null);
  return new Promise((resolve,reject)=>{
    const img=new Image();const timer=setTimeout(()=>reject(Error('image')),8000);
    img.onload=()=>{clearTimeout(timer);resolve(img);};img.onerror=()=>{clearTimeout(timer);reject(Error('image'));};
    img.src=src;
  });
}
export async function loadCardArt(card,style='site',person='site'){
  const template=chooseTemplate(card,style);
  const [base,secondary,highlight]=styles[template]||styles.Executive;
  const custom=style==='site'&&colorToken(card.studio?.primaryColor);
  const bg=custom?card.studio.primaryColor:base;
  const accent=style==='site'&&colorToken(card.studio?.accentColor)?card.studio.accentColor:
    style==='site'&&accents[card.accent]?accents[card.accent]:highlight;
  const ink=contrastInk(bg);
  const staff=person==='site'?null:card.studio?.sections?.[Number(person)];
  const who=staff?.kind==='person'?staff:null;
  const avatarID=who?who.image:card.studio?.avatar;
  const [logo,whiteLogo,signature,avatar]=await Promise.all([
    image('/assets/spyder-symbol-'+(ink==='#000000'?'black':'white')+'.png'),
    image('/assets/spyder-symbol-white.png'),
    image('/assets/SpyderSignature-v1.svg'),
    image(mediaURL(card,avatarID))
  ]);
  const layer=canvas(1440,906);layer.dataset.art=template;drawArt(layer);
  return {template,bg,secondary:custom?bg:secondary,accent,ink,logo,whiteLogo,signature,avatar,layer,
    name:who?who.title:card.name,role:who?who.role:card.role,
    phone:who?who.phone:card.studio?.showContacts===false?'':card.phone,
    email:who?who.email:card.studio?.showContacts===false?'':card.email,organization:who?card.name:'',
    handle:'@'+card.handle,slug:card.slug};
}
function line(ctx,text,x,y,width,maxSize,minSize,weight=500,ink='#fff'){
  const value=clean(text);
  if(!value)return;
  let size=maxSize;
  ctx.textBaseline='top';ctx.textAlign='left';
  const set=()=>ctx.font=weight+' '+size+'px '+font;
  set();while(size>minSize&&ctx.measureText(value).width>width){size--;set();}
  let fit=value;
  if(ctx.measureText(fit).width>width){
    const chars=Array.from(value);
    while(chars.length&&ctx.measureText(chars.join('')+'…').width>width)chars.pop();
    fit=chars.join('')+'…';
  }
  ctx.fillStyle=ink;ctx.fillText(fit,x,y);
}
function title(ctx,text,x,y,width,size,minSize,ink,maxLines=2){
  let words=clean(text).split(/\s+/);
  ctx.font='650 '+size+'px '+font;
  if(ctx.measureText(words.join(' ')).width<=width){line(ctx,text,x,y,width,size,minSize,650,ink);return size*1.2;}
  if(words.length===1)return (line(ctx,text,x,y,width,size,minSize,650,ink),size*1.2);
  let rows=[],current='';
  for(const word of words){
    if(current&&ctx.measureText(current+' '+word).width>width){rows.push(current);current=word;}
    else current+=(current?' ':'')+word;
  }
  if(current)rows.push(current);
  if(rows.length>maxLines)rows=[...rows.slice(0,maxLines-1),rows.slice(maxLines-1).join(' ')];
  rows.forEach((row,i)=>line(ctx,row,x,y+i*size*1.19,width,size,minSize,650,ink));
  return rows.length*size*1.19;
}
function brand(ctx,art,x,y,size,white=false){
  ctx.drawImage(white?art.whiteLogo:art.logo,x,y,size,size);
  line(ctx,'spyder ID',x+size*1.12,y+size*.16,size*5,size*.73,size*.6,700,white?'#fff':art.ink);
}
function circlePhoto(ctx,img,x,y,size){
  ctx.save();ctx.beginPath();ctx.arc(x+size/2,y+size/2,size/2,0,Math.PI*2);ctx.clip();
  const scale=Math.max(size/img.naturalWidth,size/img.naturalHeight);
  const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
  ctx.drawImage(img,x+(size-w)/2,y+(size-h)/2,w,h);ctx.restore();
}
function ribbon(ctx,art,w,h){
  const g=ctx.createLinearGradient(0,0,w,h);g.addColorStop(0,art.bg);g.addColorStop(1,art.secondary);
  ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
  ctx.save();ctx.globalAlpha=.74;ctx.drawImage(art.layer,0,0,w,h);ctx.restore();
}
function qr(ctx,matrix,x,y,size){
  const units=matrix.length+8,step=Math.floor(size/units);
  if(step<2)throw Error('QR too small');
  const dim=step*units,X=Math.round(x+(size-dim)/2),Y=Math.round(y+(size-dim)/2);
  ctx.fillStyle='#fff';ctx.fillRect(X,Y,dim,dim);ctx.fillStyle='#000';
  matrix.forEach((row,r)=>row.forEach((v,c)=>{if(v)ctx.fillRect(X+(c+4)*step,Y+(r+4)*step,step,step);}));
}
function localMark(ctx,art,w,h,options){
  if(options.local)line(ctx,'LOCAL TEST',w*.072,h*.9,w*.55,w*.022,w*.016,700,art.ink);
}
export function drawCard(target,art,options={}){
  const {width:w,height:h}=target;
  const ctx=target.getContext('2d',{alpha:false});
  const x=w*.085, y=h*.1;
  const matrix=options.matrix;
  ctx.save();
  if(options.side==='back'){
    ctx.fillStyle='#101010';ctx.fillRect(0,0,w,h);
    ctx.fillStyle=art.accent;ctx.fillRect(0,0,w*.019,h);
    const size=Math.min(h*.71,w*.43),qx=w-x-size,qy=(h-size)/2;
    brand(ctx,art,x,y,w*.055,true);
    const max=matrix?qx-x-w*.035:w*.8;
    const used=title(ctx,art.name,x,h*.29,max,w*.048,w*.032,'#fff');
    let top=h*.29+used+w*.018;
    for(const detail of [art.role,options.contacts?art.phone:'',options.contacts?art.email:'']){
      if(!detail)continue;
      line(ctx,detail,x,top,max,w*.026,w*.017,500,'#e6e6e6');
      top+=w*.034;
    }
    if(matrix){
      qr(ctx,matrix,qx,qy,size);
      line(ctx,options.scanLabel||'Scan to open',qx,qy+size+w*.013,size,w*.021,w*.016,600,'#fff');
    }else{
      ctx.globalAlpha=.8;ctx.drawImage(art.signature,w*.66,h*.17,w*.25,w*.25*280/300);ctx.globalAlpha=1;
    }
    line(ctx,art.handle,x,h*.82,max,w*.027,w*.019,550,'#b8b8b8');
    if(options.local)line(ctx,'LOCAL TEST',x,h*.9,max,w*.02,w*.016,700,'#fff');
  } else {
    ribbon(ctx,art,w,h);
    // High-contrast name area. The original brand ribbon remains visible to the right.
    const shade=ctx.createLinearGradient(0,0,w,0);
    shade.addColorStop(0,art.bg);shade.addColorStop(.44,art.bg);shade.addColorStop(.75,art.bg+'00');
    ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
    brand(ctx,art,x,y,w*.068);
    ctx.fillStyle=art.accent;ctx.fillRect(x,h*.39,w*.075,Math.max(3,w*.004));
    const max=w*.64;
    const used=title(ctx,art.name,x,h*.46,max,w*.066,w*.037,art.ink);
    const top=h*.46+used+w*.013;
    line(ctx,art.role||art.organization,x,top,max,w*.033,w*.022,500,art.ink);
    line(ctx,art.handle,x,h*.81,max,w*.028,w*.02,550,art.ink);
    // Avoid presenting the decorative signature as a scanner. It remains an approved brand mark.
    if(art.avatar)circlePhoto(ctx,art.avatar,w*.76,h*.34,w*.16);
    else {
      ctx.save();ctx.globalCompositeOperation=art.ink==='#000000'?'multiply':'screen';
      ctx.drawImage(art.signature,w*.745,h*.32,w*.18,w*.18*280/300);ctx.restore();
    }
    if(options.physical)line(ctx,'NFC',w*.82,y,w*.1,w*.027,w*.021,650,art.ink);
    localMark(ctx,art,w,h,options);
  }
  ctx.restore();
}
export function cardCanvas(art,options,format){
  const f=format||{width:1440,height:908};
  const c=canvas(f.width,f.height);drawCard(c,art,options);return c;
}
export function canvasBlob(canvas,type='image/png',quality){
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?.size?resolve(blob):reject(Error('Export failed')),type,quality));
}
export async function pdfExport(art,options,size){
  const format=formatFor(size);
  const out=await Promise.all(['front','back'].map(async side=>new Uint8Array(await (await canvasBlob(cardCanvas(art,{...options,side},format),'image/jpeg',.98)).arrayBuffer())));
  return printPDF(format,out[0],out[1]);
}
export function socialFrame(target,art,options,front,progress=1){
  const {width:w,height:h}=target,ctx=target.getContext('2d',{alpha:false});
  const margin=w*.08,compact=h/w<.9,square=h/w<=1.1&&!compact;
  ribbon(ctx,art,w,h);
  // A neutral dark base makes the user's accent and card the focal point.
  ctx.fillStyle='#0d0d11df';ctx.fillRect(0,0,w,h);
  brand(ctx,art,margin,h*.065,w*.06,true);
  const ease=1-Math.pow(1-Math.min(1,progress),3);
  const fw=compact?w*.45:square?w*.67:w*.84,fh=fw*front.height/front.width;
  const fx=compact?w*.485:square?(w-fw)/2:margin,fy=(compact?h*.26:square?h*.32:h*.29)+(1-ease)*Math.min(70,h*.025);
  ctx.save();ctx.globalAlpha=.5+.5*ease;
  ctx.shadowColor='#0009';ctx.shadowBlur=w*.04;ctx.shadowOffsetY=w*.018;
  ctx.drawImage(front,fx,fy,fw,fh);ctx.restore();
  const leftWidth=compact?w*.40:w*.84;
  const labelY=compact?h*.25:square?h*.14:h*.145;
  const used=title(ctx,art.name,margin,labelY,leftWidth,w*(compact?.047:square?.05:.075),w*.035,'#fff');
  line(ctx,art.role||art.organization,margin,labelY+used+w*.013,leftWidth,w*.032,w*.023,500,'#d5d5d7');
  const size=Math.min(w*(compact?.18:square?.19:.26),h*(square?.18:.23));
  const qy=compact?h*.64:square?h*.75:Math.min(h-size-h*.08,Math.max(fy+fh+h*.045,h*.69));
  if(options.matrix)qr(ctx,options.matrix,margin,qy,size);
  const detailX=margin+size+w*.035,detailWidth=(compact?w*.46:w-margin)-detailX;
  line(ctx,art.handle,detailX,qy+w*.039,detailWidth,w*(compact?.027:.04),w*.018,650,'#fff');
  line(ctx,options.scanLabel||'Scan to open',detailX,qy+w*(compact?.075:.10),detailWidth,w*.028,w*.019,500,'#d5d5d7');
  if(options.local)line(ctx,'LOCAL TEST',margin,h*.94,w*.8,w*.024,w*.019,700,'#fff');
}
export function socialCanvas(art,options,size){
  const [w,h]=socialSizes[size]||socialSizes.story;
  const c=canvas(w,h),front=cardCanvas(art,{...options,side:'front',physical:false});
  socialFrame(c,art,options,front);return c;
}
function recorderType(){
  if(typeof MediaRecorder!=='function'||typeof HTMLCanvasElement.prototype.captureStream!=='function')return '';
  return ['video/mp4;codecs=avc1.42001f','video/webm;codecs=vp9','video/webm;codecs=vp8','video/mp4','video/webm']
    .find(m=>MediaRecorder.isTypeSupported(m))||'';
}
export function videoType(){return webCodecsAvailable()?'webcodecs':recorderType()||(typeof HTMLCanvasElement.prototype.toBlob==='function'?'webp':'');}
// Silent, original short animation; hold the scan code clearly at the end.
export async function socialVideo(art,options,size,signal){
  if(webCodecsAvailable()){
    const [w,h]=socialSizes[size]||socialSizes.story;
    const c=canvas(w,h),front=cardCanvas(art,{...options,side:'front',physical:false});
    try{return await encodeAnimation(c,progress=>socialFrame(c,art,options,front,progress),signal);}
    catch(e){if(signal?.aborted)throw e;}
  }
  // WebKit can advertise MediaRecorder but return an empty stream. In that case
  // lossy WebP frames are reliable; mux them directly into a silent WebM.
  {
    const [w,h]=socialSizes[size]||socialSizes.story;
    const c=canvas(w,h),front=cardCanvas(art,{...options,side:'front',physical:false});
    try{return await encodeWebPAnimation(c,progress=>socialFrame(c,art,options,front,progress),signal);}
    catch(e){if(signal?.aborted)throw e;}
  }
  const mime=recorderType();if(!mime)throw Error('Unsupported video');
  const [w,h]=socialSizes[size]||socialSizes.story;
  const c=canvas(w,h),front=cardCanvas(art,{...options,side:'front',physical:false});
  socialFrame(c,art,options,front,0);
  const stream=c.captureStream(24);
  let recorder;
  try {recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:5_000_000});}
  catch(e){stream.getTracks().forEach(t=>t.stop());throw e;}
  return new Promise((resolve,reject)=>{
    let frame,timer,done=false,started=performance.now();const chunks=[];
    const finish=(error)=>{
      if(done)return;done=true;cancelAnimationFrame(frame);clearTimeout(timer);
      signal?.removeEventListener('abort',abort);stream.getTracks().forEach(t=>t.stop());
      if(error)reject(error);else{
        const blob=new Blob(chunks,{type:(recorder.mimeType||mime).split(';')[0]});
        if(blob.size)resolve(blob);else reject(Error('Empty video'));
      }
    };
    const abort=()=>{if(recorder.state!=='inactive')recorder.stop();finish(Error('Cancelled'));};
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onerror=()=>finish(Error('Recording failed'));
    recorder.onstop=()=>finish();
    const tick=now=>{
      const elapsed=now-started;
      socialFrame(c,art,options,front,elapsed/1300);
      if(elapsed>=4000){if(recorder.state!=='inactive')recorder.stop();}
      else frame=requestAnimationFrame(tick);
    };
    try{
      if(signal?.aborted)return finish(Error('Cancelled'));
      signal?.addEventListener('abort',abort,{once:true});
      recorder.start();frame=requestAnimationFrame(tick);timer=setTimeout(abort,10000);
    }catch(e){finish(e);}
  });
}
export const artOptions=(url,t,settings={})=>({...settings,matrix:url?qrFor(url):null,
  local:!!url&&localOrigin(new URL(url).origin),scanLabel:t('scanOpen')});
export function qrCanvas(url,target){
  const local=!target&&localOrigin(new URL(url).origin);
  const c=target||canvas(1024,local?1080:1024);
  const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
  qr(ctx,qrFor(url),0,0,Math.min(c.width,c.height));
  if(local)line(ctx,'LOCAL TEST',28,1030,968,28,22,700,'#000');
  return c;
}
