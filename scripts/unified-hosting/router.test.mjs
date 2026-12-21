import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {stageSpyder} from './stage.mjs';
import {createSpyderUnifiedWorker,PREFIX} from './router.mjs';
const source=fileURLToPath(new URL('../../site',import.meta.url));
const rq=(host,p='/',init)=>new Request('https://'+host+p,init);
const native='kepler-spider.helloiumrah.workers.dev';
function fixture(t){
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'spyder-combined-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const out=path.join(temp,'out'),manifest=stageSpyder(source,out);
 let nativeCalls=0;
 const backend={async fetch(r){nativeCalls++;return Response.json({path:new URL(r.url).pathname,method:r.method,auth:r.headers.get('authorization')})}};
 const worker=createSpyderUnifiedWorker({backend,manifest,backendHosts:[native]});
 const calls=[];
 const env={ASSETS:{async fetch(r){calls.push(r);assert(!r.headers.has('authorization'));assert(!r.headers.has('cookie'));const target=decodeURIComponent(new URL(r.url).pathname).slice(1);const file=path.join(out,'assets',target);assert(fs.existsSync(file));const bytes=fs.readFileSync(file);return new Response(r.method==='HEAD'?null:bytes,{headers:{etag:'"fixture"','set-cookie':'not-allowed=1'}});}}};
 return {out,manifest,worker,env,calls,nativeCalls:()=>nativeCalls};
}
test('actual site byte inventory, real network, CEO, nested legacy CEO, spaces and whitepaper',async t=>{
 const f=fixture(t);assert(f.manifest.inventory.length>0);
 for(const a of f.manifest.inventory){const b=fs.readFileSync(path.join(f.out,'assets',a.path));assert.equal(crypto.createHash('sha256').update(b).digest('hex'),a.sha256);}
 for(const [host,req,src] of [
  ['spyder.ac','/','index.html'],['spyder.ac','/chain','chain.html'],['ceo.spyder.ac','/','ceo/index.html'],['ceo.spyder.ac','/projects/kelvin','ceo/projects/kelvin.html'],['spyder.ac','/ceo/','ceo/index.html'],['spyder.ac','/Spider%20Blockchain%20Whitepaper/README.md','Spider Blockchain Whitepaper/README.md']]){
  const r=await f.worker.fetch(rq(host,req),f.env,{});assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),fs.readFileSync(path.join(source,src)));assert(!r.headers.has('set-cookie'));
 }
 assert.equal(f.nativeCalls(),0);
});
test('API and public host isolation, no private namespace or untrusted hosts',async t=>{
 const f=fixture(t);
 for(const [host,p,init,status] of [
  ['spyder.ac','/api/session',{},404],['ceo.spyder.ac','/v1/chat',{},404],['spyder.ac',PREFIX+'ceo/index.html',{},404],
  [native,PREFIX+'network/index.html',{},404],['ceo.spyder.ac','/%252fapi',{},400],['fake.test','/',{},421],['spyder.ac','/',{method:'POST',body:'test'},405],['ceo.spyder.ac','/chain.html',{},404]]){
  assert.equal((await f.worker.fetch(rq(host,p,init),f.env,{})).status,status);
 }
 const r=await f.worker.fetch(rq(native,'/v1/chat',{method:'POST',body:'x',headers:{authorization:'Bearer fixture'}}),f.env,{});assert.equal((await r.json()).auth,'Bearer fixture');
 assert.equal(f.nativeCalls(),1);assert.equal(f.calls.length,0);
});
test('public auth stripped, HEAD, range forwarding, network header policy and custom 404',async t=>{
 const f=fixture(t);
 let r=await f.worker.fetch(rq('spyder.ac','/assets/app.js',{method:'HEAD',headers:{cookie:'x=1',authorization:'Bearer never',range:'bytes=0-7'}}),f.env,{});
 assert.equal(r.status,200);assert.equal(r.body,null);assert.equal(r.headers.get('cache-control'),'public, max-age=300, must-revalidate');assert.equal(f.calls[0].headers.get('range'),'bytes=0-7');assert(r.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
 r=await f.worker.fetch(rq('spyder.ac','/NOTFOUND',{headers:{'if-none-match':'"fixture"'}}),f.env,{});assert.equal(r.status,404);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(f.calls.at(-1).headers.get('if-none-match'),null);assert.deepEqual(Buffer.from(await r.arrayBuffer()),fs.readFileSync(path.join(source,'404.html')));
});
test('binding redirects blocked, backend host collision rejected, CEO path cannot cross into network',async t=>{
 const f=fixture(t);const env={ASSETS:{fetch(){return Response.redirect('https://ceo.spyder.ac'+PREFIX+'ceo/index.html')}}};
 assert.equal((await f.worker.fetch(rq('ceo.spyder.ac'),env,{})).status,502);
 const backend={fetch(){}};assert.throws(()=>createSpyderUnifiedWorker({backend,manifest:f.manifest,backendHosts:['spyder.ac']}),/conflict/);
 f.manifest.hosts['ceo.spyder.ac']['/forbidden']=PREFIX+'network/index.html';assert.throws(()=>createSpyderUnifiedWorker({backend,manifest:f.manifest,backendHosts:[native]}),/escapes/);
});
