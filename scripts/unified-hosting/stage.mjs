import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PREFIX} from './router.mjs';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const allowed=new Set(['.html','.css','.js','.mjs','.json','.xml','.txt','.ico','.svg','.png','.jpg','.jpeg','.gif','.webp','.avif','.woff','.woff2','.pdf','.mp4','.webm','.md','.cff','.xlsx']);
const policy=`/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'none'; upgrade-insecure-requests

/assets/*
  Cache-Control: public, max-age=300, must-revalidate`;
function collect(root,dir=root,network=false){
 const out=[];
 for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
  const f=path.join(dir,e.name),rel=path.relative(root,f).split(path.sep).join('/');
  assert(!e.isSymbolicLink(),'Symlink '+rel);
  if(network&&rel==='ceo'){assert(e.isDirectory());continue;}
  if(network&&rel==='_headers'){assert(e.isFile()&&fs.readFileSync(f,'utf8').trim()===policy,'Network header policy changed; review router first');continue;}
  assert(!e.name.startsWith('.')&&!e.name.startsWith('__')&&!/[?#%\\\x00-\x1f]/u.test(e.name)&&!['node_modules','_headers','_redirects','_routes.json','_worker.js'].includes(e.name),'Unsafe/control file '+rel);
  assert(!/(?:\.env|\.pem|\.p12|\.key|private.?key|credential|secret)/i.test(e.name),'Potential secret '+rel);
  if(e.isDirectory())out.push(...collect(root,f,network));else{assert(e.isFile()&&allowed.has(path.extname(e.name).toLowerCase()),'Unsupported file '+rel);out.push({f,rel});}
 }return out;
}
export function stageSpyder(site,out){
 site=path.resolve(site);out=path.resolve(out);
 const ceo=path.join(site,'ceo');
 for(const root of [site,ceo])assert(fs.lstatSync(root).isDirectory()&&!fs.lstatSync(root).isSymbolicLink(),'Actual site directory required');
 assert(fs.existsSync(path.join(site,'_headers')),'Reviewed headers required');
 assert(!fs.existsSync(out)&&!out.startsWith(site+path.sep)&&!site.startsWith(out+path.sep)&&site!==out,'Separate new output required');
 const groups={network:collect(site,site,true),ceo:collect(ceo)};
 assert(Object.values(groups).every(files=>files.some(f=>f.rel==='index.html')),'Both real entry pages required');
 const hosts={'spyder.ac':Object.create(null),'ceo.spyder.ac':Object.create(null)},inventory=[];
 const add=(h,k,v)=>{assert(!Object.hasOwn(hosts[h],k)||hosts[h][k]===v,'Ambiguous route '+h+k);hosts[h][k]=v;};
 const map=(h,rel,target)=>{
  assert(!/^\/(?:api|v1|oauth|admin|internal)(?:\/|$)/i.test(rel),'API route collision '+rel);
  add(h,rel,target);
  if(rel==='/index.html')add(h,'/',target);
  else if(rel.endsWith('/index.html')){const parent=rel.slice(0,-'index.html'.length);add(h,parent,target);add(h,parent.slice(0,-1),target);}
  else if(rel.endsWith('.html'))add(h,rel.slice(0,-5),target);
 };
 for(const [group,files] of Object.entries(groups))for(const item of files){
  const target=PREFIX+group+'/'+item.rel;
  map(group==='network'?'spyder.ac':'ceo.spyder.ac','/'+item.rel,target);
  // Preserve the existing network site's nested /ceo tree without duplicating bytes.
  if(group==='ceo')map('spyder.ac','/ceo/'+item.rel,target);
 }
 fs.mkdirSync(out);
 for(const [group,files] of Object.entries(groups))for(const {f,rel} of files){
  const dest=PREFIX.slice(1)+group+'/'+rel,bytes=fs.readFileSync(f),target=path.join(out,'assets',dest);
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes,{flag:'wx'});inventory.push({path:dest,bytes:bytes.length,sha256:hash(bytes)});
 }
 const manifest={mode:'local-review-only',hosts,inventory};
 fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(out,'site-manifest.mjs'),'export default '+JSON.stringify({hosts},null,2)+';\n',{flag:'wx'});
 console.log('Spyder review staged:',inventory.length,'files,',Object.keys(hosts['spyder.ac']).length,'network paths,',Object.keys(hosts['ceo.spyder.ac']).length,'CEO paths');
 return manifest;
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
 if(process.argv.length!==4)throw Error('Usage: node scripts/unified-hosting/stage.mjs site <new-output>');
 stageSpyder(...process.argv.slice(2));
}
