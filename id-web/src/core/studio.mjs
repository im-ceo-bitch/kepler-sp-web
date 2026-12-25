export const sectionKinds=Object.freeze(['text','link','person','photo','contact']);
export const assetToken=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
export const colorToken=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
export const safeHTTPS=value=>{
  if(typeof value!=='string'||value.length>500||!value.startsWith('https://')||/[\s\\\u0000-\u001f\u007f-\u009f]/.test(value))return false;
  const host=value.slice(8).split(/[/?#]/)[0];
  return host.includes('.')&&host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)&&!s.toLowerCase().startsWith('xn--'));
};
export const blankSection=kind=>({kind,title:'',description:'',role:'',url:'',phone:'',email:'',image:null});
export function studioFrom(value={}) {
  return {
    avatar:assetToken(value.avatar)?value.avatar:null,
    coverImage:assetToken(value.coverImage)?value.coverImage:null,
    backgroundImage:assetToken(value.backgroundImage)?value.backgroundImage:null,
    primaryColor:colorToken(value.primaryColor)?value.primaryColor:null,
    accentColor:colorToken(value.accentColor)?value.accentColor:null,
    blur:Number.isInteger(value.blur)&&value.blur>=0&&value.blur<=24?value.blur:0,
    showContacts:value.showContacts!==false,showBio:value.showBio!==false,
    sections:(value.sections||[]).map(s=>({...blankSection(s.kind),...s}))
  };
}
export function studioInput(studio) {
  if(!studio)return undefined;
  const {avatar,coverImage,backgroundImage,primaryColor,accentColor,blur,showContacts,showBio,sections}=studio;
  const out={blur,showContacts,showBio,sections:sections.map(s=>{
    const next={kind:s.kind,title:s.title.trim()};
    for(const k of ['description','role','url','phone','email'])if(s[k]?.trim())next[k]=s[k].trim();
    if(s.image)next.image=s.image;
    return next;
  })};
  for(const [k,v] of Object.entries({avatar,coverImage,backgroundImage,primaryColor,accentColor}))if(v)out[k]=v;
  if(!avatar&&!coverImage&&!backgroundImage&&!primaryColor&&!accentColor&&!blur&&showContacts&&showBio&&!sections.length)return undefined;
  return out;
}
const length=(v,max)=>typeof v==='string'&&Array.from(v).length<=max&&!/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(v);
const phoneOK=v=>!v||/^\+[1-9][0-9]{6,14}$/.test(v);
const emailOK=v=>!v||v.length<=254&&/^[a-z0-9_+.-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(v)&&!v.startsWith('.')&&!v.includes('..')&&!v.includes('.@')&&v.split('@')[1].split('.').every(s=>s.length<=63&&!s.startsWith('-')&&!s.endsWith('-'));
export function studioError(studio) {
  if(!studio)return null;
  if(studio.sections.length>16)return 'studioLimit';
  for(const s of studio.sections){
    if(!sectionKinds.includes(s.kind)||!s.title.trim()||!length(s.title,120)||!length(s.description,600)||!length(s.role,80))return 'sectionInvalid';
    if(s.kind==='link'&&!safeHTTPS(s.url.trim()))return 'linkInvalid';
    if(s.kind==='photo'&&!assetToken(s.image))return 'photoRequired';
    if(s.kind==='contact'&&!s.phone.trim()&&!s.email.trim())return 'contactRequired';
    if(!phoneOK(s.phone.trim()))return 'invalidPhone';
    if(!emailOK(s.email.trim()))return 'invalidEmail';
  }
  return null;
}
export function mediaURL(card,id) {
  if(!assetToken(id))return '';
  if(card.publicMedia&&/^[a-z0-9-]{1,63}$/.test(card.handle)&&/^[a-z0-9-]{1,63}$/.test(card.slug))return '/v1/public/'+card.handle+'/'+card.slug+'/assets/'+id;
  if(!card.publicMedia&&/^[a-zA-Z0-9_-]{1,128}$/.test(card.spaceId||''))return '/v1/spaces/'+card.spaceId+'/assets/'+id;
  return '';
}
// The browser scales common phone photos locally, then Rust validates and re-encodes.
// Neither the original name nor original metadata is sent to the API.
export async function preparePhoto(file) {
  if(!file||!file.size||file.size>20*1024*1024||
    (file.type?!['image/jpeg','image/png','image/webp'].includes(file.type):!/\.(jpe?g|png|webp)$/i.test(file.name||'')))throw Error('imageInvalid');
  const url=URL.createObjectURL(file);
  try {
    const img=new Image();
    img.src=url;
    await img.decode();
    const w=img.naturalWidth,h=img.naturalHeight;
    if(!w||!h||w*h>60_000_000)throw Error('imageInvalid');
    const factor=Math.min(1,1400/w,1400/h,Math.sqrt(1_450_000/(w*h)));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.floor(w*factor));canvas.height=Math.max(1,Math.floor(h*factor));
    const ctx=canvas.getContext('2d',{alpha:false});
    if(!ctx)throw Error('imageInvalid');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.88));
    if(!blob||!blob.size||blob.size>2097152)throw Error('imageInvalid');
    return blob;
  } catch {throw Error('imageInvalid');} finally {URL.revokeObjectURL(url);}
}
export function moveSection(sections,from,to) {
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=sections.length||to>=sections.length)return false;
  const [section]=sections.splice(from,1);sections.splice(to,0,section);return true;
}
export function contrastInk(hex){
  const [r,g,b]=hex.slice(1).match(/../g).map(n=>parseInt(n,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
  return .2126*r+.7152*g+.0722*b >.179?'#000000':'#ffffff';
}
