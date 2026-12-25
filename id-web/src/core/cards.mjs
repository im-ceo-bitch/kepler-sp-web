import { isHandle, templates } from './preview.mjs';
import { validSlug, pathFor, toCard } from './client.mjs';
import { qrMatrix } from '../vendor/qr.mjs';

export const cardToken=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value);
export const scanPath=id=>cardToken(id)?'/c/'+id:null;
export const scanId=path=>/^\/c\/([0-9a-f]{32})$/.exec(path)?.[1]||null;
export const paperSizes=Object.freeze({nfc:[85.6,53.98],classic:[90,50],euro:[85,55]});
export const socialSizes=Object.freeze({story:[1080,1920],portrait:[1080,1350],square:[1080,1080],wide:[1200,630]});
export const cardThemes=Object.freeze(['site',...templates]);
export const validLabel=value=>typeof value==='string'&&value.trim().length>0&&Array.from(value.trim()).length<=60&&!/[\u0000-\u001f\u007f-\u009f]/.test(value);
export const localOrigin=origin=>typeof origin==='string'&&/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9][0-9]{0,4}$/.test(origin)&&Number(origin.slice(origin.lastIndexOf(':')+1))<=65535;
function trustedOrigin(origin){
  // Production canonical origin must be explicitly switched during deployment.
  return localOrigin(origin)||origin==='https://id.spyder.ac';
}
export function profileURL(origin,card){
  if(!trustedOrigin(origin)||!isHandle(card.handle)||!validSlug(card.slug))throw Error('Invalid card target');
  // Explicit immutable space slug, including the default space.
  return origin+pathFor({...card,isDefault:false},'unlisted');
}
export function physicalURL(origin,id){
  if(!trustedOrigin(origin)||!cardToken(id))throw Error('Invalid card link');
  return origin+scanPath(id);
}
export function publishedCard(snapshot){
  if(!snapshot||!isHandle(snapshot.handle)||!validSlug(snapshot.space))throw Error('Invalid publication');
  return toCard({...snapshot,slug:snapshot.space,isDefault:false,visibility:'public',publicMedia:true});
}
export function qrFor(url){
  // Generated links only; no arbitrary data, user-supplied redirect or network lookup.
  const m=/^(http:\/\/(?:127\.0\.0\.1|localhost):[1-9][0-9]{0,4}|https:\/\/id\.spyder\.ac)(\/[^?#]*)$/.exec(url);
  if(!m||!trustedOrigin(m[1]))throw Error('Invalid scan target');
  const p=m[2];
  const profile=/^\/@([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(p);
  if(!scanId(p)&&!(profile&&isHandle(profile[1])&&validSlug(profile[2])))throw Error('Invalid scan target');
  return qrMatrix(url);
}
// NFC Forum well-known URI record, single short record with URI prefix compression.
// This is an NDEF message (.ndef), not a raw tag-memory/TLV dump.
export function ndefURI(url){
  // Same validation as the QR; data bytes are ASCII. No access/recovery key in a tag.
  qrFor(url);
  const prefix=url.startsWith('https://')?0x04:0x03;
  const body=new TextEncoder().encode(url.slice(prefix===4?8:7));
  if(body.length+1>255)throw Error('URI too long');
  return Uint8Array.from([0xd1,0x01,body.length+1,0x55,prefix,...body]);
}
export function formatFor(key){
  const [w,h]=paperSizes[key]||paperSizes.nfc;
  const bleed=3, dpi=300;
  return {w,h,bleed,dpi,width:Math.round((w+bleed*2)*dpi/25.4),height:Math.round((h+bleed*2)*dpi/25.4)};
}
export function chooseTemplate(card,key){return templates.includes(key)?key:card.template;}
const encoder=new TextEncoder();
const ascii=s=>encoder.encode(s);
const n=v=>Number(v.toFixed(4)).toString();
const pts=mm=>n(mm*72/25.4);
// Two actual PDF pages with their own identical MediaBox, BleedBox and TrimBox.
// Each page contains a 300dpi raster; text is pre-rendered, no missing font dependency.
// No JS, metadata, external references, annotations, or PDF/X/CMYK claims.
export function printPDF(format,front,back){
  const {w,h,bleed,width,height}=format;
  if(!Object.values(paperSizes).some(([x,y])=>x===w&&y===h)||bleed!==3||
    width!==formatFor(Object.keys(paperSizes).find(k=>paperSizes[k][0]===w&&paperSizes[k][1]===h)).width||
    height!==Math.round((h+2*bleed)*300/25.4))throw Error('Invalid print size');
  const media='[0 0 '+pts(w+2*bleed)+' '+pts(h+2*bleed)+']';
  const trim='['+pts(bleed)+' '+pts(bleed)+' '+pts(w+bleed)+' '+pts(h+bleed)+']';
  const chunks=[ascii('%PDF-1.4\n'),Uint8Array.from([37,226,227,207,211,10])];
  let length=chunks.reduce((sum,bytes)=>sum+bytes.length,0);
  const offsets=[0];
  const push=bytes=>{chunks.push(bytes);length+=bytes.length;};
  const obj=(id,body,raw)=>{
    offsets[id]=length;push(ascii(id+' 0 obj\n'+body));
    if(raw){push(ascii('\nstream\n'));push(raw);push(ascii('\nendstream'));}
    push(ascii('\nendobj\n'));
  };
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,'<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>');
  for(const [page,jpeg] of [[3,front],[6,back]]){
    if(!(jpeg instanceof Uint8Array)||jpeg.length<4||jpeg[0]!==255||jpeg[1]!==216||jpeg.at(-2)!==255||jpeg.at(-1)!==217||jpeg.length>8_000_000)throw Error('Invalid JPEG');
    obj(page,'<< /Type /Page /Parent 2 0 R /MediaBox '+media+' /BleedBox '+media+' /TrimBox '+trim+' /Resources << /XObject << /Im0 '+(page+1)+' 0 R >> >> /Contents '+(page+2)+' 0 R >>');
    obj(page+1,'<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>',jpeg);
    const commands=ascii('q\n'+pts(w+2*bleed)+' 0 0 '+pts(h+2*bleed)+' 0 0 cm\n/Im0 Do\nQ\n');
    obj(page+2,'<< /Length '+commands.length+' >>',commands);
  }
  const start=length;
  push(ascii('xref\n0 9\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n'));
  return new Blob(chunks,{type:'application/pdf'});
}
