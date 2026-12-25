// Deterministic optional single-file preview for offline design review. Never deploy this file.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
const src=new URL('../src/',import.meta.url);
const read=name=>readFile(new URL(name,src),'utf8');
const modules=['core/routes.mjs','core/preview.mjs','core/locale.mjs','core/studio.mjs','ui/icons.mjs','ui/art.mjs','ui/studio-render.mjs','ui/design.mjs','ui/views.mjs','app.mjs'];
const assets={'favicon-48.png':'image/png','spyder-symbol-black.png':'image/png','spyder-symbol-white.png':'image/png',
  'founder.webp':'image/webp','SpyderSignature-v1.svg':'image/svg+xml'};
const embedded={};
for (const [name,mime] of Object.entries(assets)) {
  embedded['assets/'+name]='data:'+mime+';base64,'+(await readFile(new URL('assets/'+name,src))).toString('base64');
}
function inlineAssets(value){
  for(const [name,data] of Object.entries(embedded))value=value.replaceAll(name,data);
  return value;
}
let code="'use strict';\n";
for (const module of modules) {
  let body=(await read(module)).replace(/^import .+ from '[^']+';\n/gm,'');
  const names=[...body.matchAll(/^export (?:const|(?:async )?function) (\w+)/gm)].map(x=>x[1]);
  body=body.replace(/^export (?=(?:const|(?:async )?function) )/gm,'');
  if (/^(?:import|export)\b/m.test(body))throw Error('Unsupported module syntax: '+module);
  code+=names.length?'const {'+names.join(',')+'}=(()=>{\n'+body+'\nreturn {'+names.join(',')+'};\n})();\n':'(()=>{\n'+body+'\n})();\n';
}
code=inlineAssets(code).replace(/<\/script/gi,'<\\/script');
const css=await read('app.css')+'\n'+await read('design.css');
if (/<\/style/i.test(css))throw Error('Invalid embedded stylesheet');
const hash=value=>"'sha256-"+createHash('sha256').update(value).digest('base64')+"'";
const policy="default-src 'none'; script-src "+hash(code)+"; style-src "+hash(css)+"; img-src data:; base-uri 'none'; form-action 'none'";
const html=inlineAssets(await read('index.html'))
  .replace('<meta charset="utf-8">','<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="'+policy+'">')
  .replace('  <link rel="stylesheet" href="app.css">\n  <link rel="stylesheet" href="design.css">','  <style>'+css+'</style>')
  .replace('<script type="module" src="app.mjs"></script>','<script>'+code+'</script>');
const output=resolve(process.argv[2]||'Spyder-ID-Preview-03.html');
await writeFile(output,html,{flag:'wx'});
console.log('Offline preview:',output);
