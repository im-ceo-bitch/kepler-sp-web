import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { test } from 'node:test';
import { createGateway } from '../scripts/connected.mjs';

async function fixture(t){
  async function start(server){
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    return server.address().port;
  }
  const calls=[];
  const backend=await start(createServer(async(req,res)=>{
    const body=[];
    for await(const chunk of req)body.push(chunk);
    calls.push({url:req.url,method:req.method,headers:req.headers,body:Buffer.concat(body).toString()});
    res.writeHead(200,{'content-type':'application/json','etag':'"v7"',
      'set-cookie':'spyder_local_session_test=sample; HttpOnly; SameSite=Strict; Path=/v1',
      'access-control-allow-origin':'*','x-irrelevant':'dropped'});
    res.end('{"title":"Тест"}');
  }));
  const port=await start(createGateway(backend));
  const origin='http://127.0.0.1:'+port;
  const call=(path,method='GET',headers={},body)=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,path,method,headers,agent:false},res=>{
      const chunks=[];
      res.on('data',x=>chunks.push(x));
      res.on('error',reject);
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
    });
    req.on('error',reject);
    req.end(body);
  });
  return {call,origin,backend,calls,port};
}

test('connected preview serves only web assets and approved browser routes',async t=>{
  const {call,calls}=await fixture(t);
  for(const path of ['/','/sign-in','/register','/recover','/@aziz','/@aziz/business','/app','/app/spaces/one/edit','/app/cards','/app/print','/app/share','/c/'+'a'.repeat(32)]){
    const response=await call(path);
    assert.equal(response.status,200,path);
    assert.match(response.headers['content-security-policy'],/connect-src 'self'/);
    assert.equal(response.headers['cache-control'],'no-store');
    assert.equal(response.headers['content-type'],'text/html; charset=utf-8');
    assert.match(response.body,/connected\.mjs/);
    assert.equal((await call(path,'HEAD')).body,'');
  }
  // Recursively inspect modules served by this gateway, including nested public navigation.
  const pending=new Set(['/connected.css','/connected.mjs','/app.css','/ui/account.mjs','/core/client.mjs','/assets/founder.webp']);
  for(const path of pending){
    const result=await call(path);
    assert.equal(result.status,200,path);
    if(path.endsWith('.mjs')){
      assert.match(result.headers['content-type'],/^text\/javascript/);
      for(const [,specifier] of result.body.matchAll(/^import\s+[^;]+?\s+from\s+['"]([^'"]+)['"]/gm)){
        const target=new URL(specifier,'http://127.0.0.1'+path);
        assert.equal(target.origin,'http://127.0.0.1');
        pending.add(target.pathname);
      }
    }
  }
  for(const path of ['/health/metrics','/health/ready','/other','/dev/spyder.sqlite','/site/','/scripts/preview.mjs',
    '/v1/../health/live','/v1/%2e%2e/health','/v1/spaces?http://host','/../docs/spyder-id/openapi.json',
    '/@id','/@aziz/api','/c/xyz','/c/'+'a'.repeat(32)+'/','/ui/../../site/index.html','//other','/v1//spaces']){
    assert.equal((await call(path)).status,404,path);
  }
  assert.equal((await call('/app.css','POST')).status,405);
  assert.equal((await call('/app.css','GET',{host:'id.spyder.ac'})).status,421);
  assert.equal(calls.length,0);
});

test('connected gateway validates source and forwards only the necessary request and response headers',async t=>{
  const {call,calls,backend,origin,port}=await fixture(t);
  const cookie='spyder_local_session_'+port+'=sample';
  for(const headers of [{},{origin:'null'},{origin:'https://other.invalid'},{origin,'sec-fetch-site':'same-site'}]){
    assert.equal((await call('/v1/auth/register','POST',headers,'{}')).status,403);
  }
  assert.equal((await call('/v1/spaces','GET',{host:'id.spyder.ac'})).status,421);
  assert.equal((await call('/v1/session','GET',{cookie:cookie+'; '+cookie})).status,401);
  assert.equal((await call('/v1/session','GET',{origin:'https://other.invalid'})).status,403);
  assert.equal((await call('/v1/session','OPTIONS')).status,405);
  assert.equal(calls.length,0);
  const body='{"title":"Тест"}';
  const path='/v1/spaces/space-a/draft';
  const result=await call(path,'PUT',{origin,cookie:'unrelated=private; '+cookie,
    'x-csrf-token':'demo','content-type':'application/json','if-match':'"v6"',
    'x-forwarded-for':'remote','authorization':'unrelated'},body);
  assert.equal(calls.length,1);
  const [received]=calls;
  assert.equal(received.headers.host,'127.0.0.1:'+backend);
  assert.equal(received.headers.origin,origin);
  assert.equal(received.headers.cookie,cookie);
  assert.equal(received.headers['if-match'],'"v6"');
  assert.equal(received.headers['x-csrf-token'],'demo');
  assert.equal(received.headers['x-forwarded-for'],undefined);
  assert.equal(received.headers.authorization,undefined);
  assert.equal(received.url,path);
  assert.equal(received.method,'PUT');
  assert.equal(received.body,body);
  assert.equal(result.status,200);
  assert.equal(result.headers.etag,'"v7"');
  assert.equal(result.headers['cache-control'],'no-store');
  assert.match(result.headers['set-cookie'][0],/HttpOnly/);
  assert.equal(result.headers['access-control-allow-origin'],undefined);
  assert.equal(result.headers['x-irrelevant'],undefined);
  assert.equal(result.body,body);
  await call('/v1/public/aziz?space=business','GET',{cookie});
  assert.equal(calls[1].headers.cookie,undefined);
  assert.equal(calls[1].url,'/v1/public/aziz?space=business');
  await call('/v1/public/cards/'+'a'.repeat(32),'GET',{cookie});
  assert.equal(calls[2].headers.cookie,undefined);
});
