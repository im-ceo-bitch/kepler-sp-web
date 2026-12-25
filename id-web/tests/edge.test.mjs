import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorker,policy} from '../edge/worker.mjs';
import {originGateway} from '../edge/origin.mjs';
import {createServer,request as httpRequest} from 'node:http';
const domain='https://id.spyder.ac', key='a'.repeat(64);
const seen=[];
const env={ASSETS:{fetch:async r=>{seen.push(new URL(r.url).pathname);return new Response('fixture',{headers:{'content-type':'text/html'}});}}};
const ready={...env,ID_LAUNCH_ENABLED:'1',ID_ORIGIN_KEY:key};
const worker=createWorker(async (url,opts)=>{seen.push({url,opts});return new Response(JSON.stringify({status:'ok'}),{headers:{'content-type':'application/json'}});});
test('prelaunch only serves approved shell, no registration, no false readiness',async()=>{
 assert.equal((await worker.fetch(new Request(domain),env)).status,200);assert.equal(seen.at(-1),'/launch.html');
 assert.equal((await worker.fetch(new Request(domain+'/sign-in'),env)).status,503);
 assert.equal((await worker.fetch(new Request(domain+'/v1/auth/register',{method:'POST'}),env)).status,503);
 const r=await worker.fetch(new Request(domain+'/status'),env);assert.equal(r.status,503);assert.equal((await r.json()).mode,'prelaunch');
 for(const p of ['/health/metrics','/legacy/register','/connected.html','/launch.html','/app.mjs','/edge/worker.mjs','/.env','/random'])assert.equal((await worker.fetch(new Request(domain+p),env)).status,404,p);
 assert.equal((await worker.fetch(new Request('https://api.spyder.ac/'),env)).status,421);
});
test('connected origin contract, status, exact host and security headers',async()=>{
 const status=await worker.fetch(new Request(domain+'/status'),ready);assert.equal(status.status,200);
 assert.equal(seen.at(-1).url,'https://id-origin.spyder.ac/health/ready');assert.equal(seen.at(-1).opts.headers['x-spyder-edge-key'],key);
 const shell=await worker.fetch(new Request(domain+'/@aziz'),ready);assert.equal(shell.status,200);assert.equal(seen.at(-1),'/connected.html');
 assert.equal(shell.headers.get('content-security-policy'),policy['content-security-policy']);assert.equal(shell.headers.get('cache-control'),'no-store');
 const r=await worker.fetch(new Request(domain+'/v1/session',{headers:{cookie:'other=x; __Host-spyder_session=abc',authorization:''}}),ready);assert.equal(r.status,200);
 const h=seen.at(-1).opts.headers;assert.equal(h.get('cookie'),'__Host-spyder_session=abc');assert.equal(h.has('authorization'),false);
 await worker.fetch(new Request(domain+'/v1/public/identity/capabilities',{headers:{cookie:'__Host-spyder_session=abc',authorization:'Bearer invalid'}}),ready);
 assert.equal(seen.at(-1).opts.headers.has('cookie'),false);assert.equal(seen.at(-1).opts.headers.has('authorization'),false);
 const write=(headers)=>new Request(domain+'/v1/identity/key/start',{method:'POST',headers,body:'{}'});
 assert.equal((await worker.fetch(write({origin:'https://evil.example'}),ready)).status,403);
 assert.equal((await worker.fetch(write({}),ready)).status,403);
 assert.equal((await worker.fetch(write({origin:domain,'x-csrf-token':'test'}),ready)).status,200);
 assert.equal(seen.at(-1).opts.headers.get('x-csrf-token'),'test');
 assert.equal((await worker.fetch(write({'x-spyder-client':'ios'}),ready)).status,403);
 assert.equal((await worker.fetch(write({'x-spyder-client':'ios'}),{...ready,ID_NATIVE_ENABLED:'1'})).status,200);
 assert.equal((await worker.fetch(new Request(domain+'/v1/session',{headers:{cookie:'__Host-spyder_session=a; __Host-spyder_session=b'}}),ready)).status,403);
});
test('no redirect forwarding or origin credentials leak; status fails closed',async()=>{
 const redirect=createWorker(async()=>new Response(null,{status:302,headers:{location:'https://evil.example'}}));
 assert.equal((await redirect.fetch(new Request(domain+'/v1/session'),ready)).status,502);
 const down=createWorker(async()=>{throw Error('unavailable')});
 assert.equal((await down.fetch(new Request(domain+'/status'),ready)).status,503);
 assert.equal((await down.fetch(new Request(domain+'/v1/session'),ready)).status,503);
});
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port)));
const close=s=>new Promise(r=>s.close(r));
function call(port,path,headers,method='GET'){
 return new Promise((resolve,reject)=>{const q=httpRequest({hostname:'127.0.0.1',port,path,method,headers},r=>{r.resume();r.on('end',()=>resolve(r.statusCode));});q.on('error',reject);q.end();});
}
test('origin gateway rejects arbitrary direct requests and only forwards authorized API',async()=>{
 let count=0,last;const backend=createServer((q,r)=>{count++;last=q.headers;r.writeHead(200,{'content-type':'application/json'});r.end('{"status":"ok"}');});
 const bp=await listen(backend),gateway=originGateway({key,backendPort:bp}),gp=await listen(gateway);
 try{
  const good={host:'id-origin.spyder.ac','x-spyder-edge-key':key};
  assert.equal(await call(gp,'/health/ready',{host:'id-origin.spyder.ac'}),403);
  assert.equal(await call(gp,'/health/metrics',good),404);
  assert.equal(await call(gp,'/health/ready',{...good,host:'root.spyder.ac'}),403);
  assert.equal(await call(gp,'/v1/session',good),200);
  assert.equal(last['x-spyder-edge-key'],undefined);assert.equal(last.host,'127.0.0.1:'+bp);
  assert.equal(await call(gp,'/v1/public/identity/capabilities',{...good,cookie:'private',authorization:'Bearer xxx'}),200);assert.equal(last.cookie,undefined);assert.equal(last.authorization,undefined);
  assert.equal(await call(gp,'/v1/identity/key/start',{...good,origin:'https://evil.example'},'POST'),403);
  assert.equal(count,2);
 }finally{await close(gateway);await close(backend);}
});
