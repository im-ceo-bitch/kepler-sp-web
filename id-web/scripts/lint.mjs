// Focused checks for the two no-build clients. Runs without installing packages.
import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, relative, resolve, dirname } from 'node:path';
import { copy } from '../src/core/locale.mjs';
import { messages } from '../src/core/strings.mjs';
import { templates } from '../src/core/preview.mjs';

const base=fileURLToPath(new URL('../',import.meta.url));
const src=resolve(base,'src');
let count=0;
const errors=[];
async function inspect(folder) {
  for (const entry of await readdir(folder,{withFileTypes:true})) {
    const file=join(folder,entry.name);
    if (entry.isDirectory()) {await inspect(file);continue;}
    if (!/\.(html|mjs|css)$/.test(file)) continue;
    const text=await readFile(file,'utf8');
    const check=(valid,msg)=>{if (!valid) errors.push(relative(base,file)+': '+msg);};
    count++;
    check(!/[ \t]+$/m.test(text) && text.endsWith('\n'),'whitespace');
    check(!/^(?:<<<<<<<|=======|>>>>>>>)/m.test(text),'merge conflict');
    if (entry.name.endsWith('.mjs')) {
      const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});
      check(result.status===0,result.stderr);
    }
    if (!file.startsWith(src+'/')) continue;
    check(!/\b(?:eval|WebSocket|EventSource|XMLHttpRequest|sendBeacon)\s*\(/.test(text),
      'no dynamic execution or client API calls in the offline preview');
    if (file!==join(src,'core/client.mjs')) check(!/\bfetch\s*\(/.test(text),'network access outside client');
    check(!/\b(?:href|src)=["'](?:\/\/|https?:)|@import\s|url\(\s*["']?https?:/i.test(text),'external resource');
    for (const [,key] of text.matchAll(/\bt\('([^']+)'\)/g)) {
      check(Object.hasOwn(copy,key) || Object.hasOwn(messages,key),'unknown text key '+key);
    }
    for (const [,dep] of text.matchAll(/^import .+ from '([^']+)';/gm)) {
      const target=resolve(dirname(file),dep);
      check(target.startsWith(src+'/') && target.endsWith('.mjs'),'non-local dependency '+dep);
      if (target.startsWith(src+'/')) await readFile(target);
    }
  }
}
await inspect(base);
const api=JSON.parse(await readFile(new URL('../../docs/spyder-id/openapi.json',import.meta.url),'utf8'));
const schemas=Object.values(api.components.schemas);
const apiNames=schemas.find(s=>s.properties?.template)?.properties.template.enum;
if (JSON.stringify(apiNames?.slice().sort())!==JSON.stringify([...templates].sort())) {
  errors.push('template names differ from API proposal');
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode=1;
} else console.log('PASS',count,'source files, local imports, preview boundaries and template names');
