// Explicit release asset inventory: excludes offline preview, server sources, secrets and tools.
import {mkdir,cp,writeFile,lstat,readFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const here=dirname(fileURLToPath(import.meta.url)),src=resolve(here,'../src');
const files=['connected.html','connected.mjs','connected.css','cards.css','signature.css','identity.css','app.css','design.css',
 'core/locale.mjs','core/preview.mjs','core/routes.mjs','core/client.mjs','core/strings.mjs','core/studio.mjs','core/cards.mjs','core/video.mjs','core/signature.mjs','core/identity.mjs','vendor/qr.mjs',
 'ui/account.mjs','ui/card-center.mjs','ui/card-art.mjs','ui/signature.mjs','ui/identity.mjs','ui/studio-editor.mjs','ui/studio-render.mjs','ui/art.mjs','ui/icons.mjs','ui/views.mjs','ui/design.mjs',
 'assets/SpyderSignature-v1.svg','assets/favicon-48.png','assets/founder.webp','assets/spyder-symbol-black.png','assets/spyder-symbol-white.png'];
const out=process.argv[2];if(!out)throw Error('Specify new output directory');
await mkdir(out,{recursive:false});
const manifest={};
for(const [base,list] of [[src,files],[here,['launch.html','launch.css']]]){
 for(const f of list){
  const from=join(base,f),to=join(out,f),st=await lstat(from);if(!st.isFile()||st.isSymbolicLink())throw Error('Invalid source '+f);
  await mkdir(dirname(to),{recursive:true});await cp(from,to,{errorOnExist:true,force:false});
  const bytes=await readFile(to);manifest['/'+f]={hash:createHash('sha256').update(bytes).digest('hex').slice(0,32),size:bytes.length};
 }
}
console.log(JSON.stringify(manifest));
