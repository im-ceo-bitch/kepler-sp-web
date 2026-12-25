// Private loopback launcher. Keep the disconnected design preview and the public sites separate.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { access, lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { homedir } from 'node:os';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRoute } from '../src/core/routes.mjs';
import { scanId } from '../src/core/cards.mjs';

const loopback = '127.0.0.1';
const root = fileURLToPath(new URL('../../',import.meta.url));
const assets = new Map([
  'connected.mjs', 'connected.css', 'cards.css', 'signature.css', 'identity.css', 'app.css', 'design.css',
  'core/locale.mjs', 'core/preview.mjs', 'core/routes.mjs', 'core/client.mjs', 'core/strings.mjs', 'core/studio.mjs', 'core/cards.mjs', 'core/video.mjs', 'core/signature.mjs', 'core/identity.mjs', 'vendor/qr.mjs',
  'ui/account.mjs', 'ui/card-center.mjs', 'ui/card-art.mjs', 'ui/signature.mjs', 'ui/identity.mjs', 'ui/studio-editor.mjs','ui/studio-render.mjs', 'ui/art.mjs', 'ui/icons.mjs', 'ui/views.mjs', 'ui/design.mjs',
  'assets/SpyderSignature-v1.svg', 'assets/favicon-48.png', 'assets/founder.webp',
  'assets/spyder-symbol-black.png', 'assets/spyder-symbol-white.png'
].map(name=>['/'+name, new URL('../src/'+name,import.meta.url)]));
const shell = new URL('../src/connected.html',import.meta.url);
const routes = new Set(['home','signIn','onboarding','dashboard','spaces','studio','cards','print','share','business','people','settings','security','profile','signature','document','requests','verify']);
const localEntry=new Set(['/register','/recover','/legacy/login','/legacy/register','/auth/callback','/app/settings/security']);
const mime = {
  '.html':'text/html; charset=utf-8', '.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8', '.png':'image/png', '.webp':'image/webp', '.svg':'image/svg+xml'
};
const isolation = {
  'cache-control':'no-store', 'x-content-type-options':'nosniff', 'x-robots-tag':'noindex, nofollow',
  'referrer-policy':'no-referrer', 'cross-origin-resource-policy':'same-origin',
  'content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};
const webPolicy = isolation['content-security-policy']+"; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:";
const responseHeaders = ['content-type','content-length','content-disposition','etag','retry-after','x-request-id','set-cookie'];
const requestHeaders = ['origin','content-type','content-length','x-csrf-token','if-match'];
const apiTarget = /^\/v1\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*(?:\?space=[a-z0-9-]+)?$/;

function reject(res,status,code='unavailable'){
  if(res.headersSent) return res.destroy();
  res.writeHead(status,{...isolation,'content-type':'application/json; charset=utf-8'});
  res.end(JSON.stringify({code}));
}

function proxy(req,res,port,webPort){
  // Do not forward arbitrary headers, other apps' cookies, or cookies on public reads.
  const headers={};
  for(const name of requestHeaders) {
    const values=req.headersDistinct[name];
    if(values?.length>1)return reject(res,400,'invalid');
    if(values)headers[name]=values[0];
  }
  if(!req.url.startsWith('/v1/public/')){
    const key='spyder_local_session_'+webPort+'=';
    const cookies=(req.headers.cookie||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(key));
    if(cookies.length>1)return reject(res,401,'unauthorized');
    if(cookies.length===1)headers.cookie=cookies[0];
  }
  const upstream=request({hostname:loopback,port,agent:false,path:req.url,method:req.method,headers},reply=>{
    const out={...isolation};
    for(const name of responseHeaders)if(reply.headers[name]!==undefined)out[name]=reply.headers[name];
    res.writeHead(reply.statusCode,out);
    reply.on('error',()=>res.destroy());
    reply.pipe(res);
  });
  upstream.setTimeout(15000,()=>upstream.destroy());
  upstream.on('error',()=>reject(res,502,'service_unavailable'));
  req.on('error',()=>upstream.destroy());
  res.on('close',()=>upstream.destroy());
  req.pipe(upstream);
}

// The real port is assigned before connecting to the runtime, including when tests request port 0.
export function createGateway(backendPort,ready=()=>true,webHost=loopback){
  if(![loopback,"localhost"].includes(webHost))throw Error("Invalid local host");
  if(!Number.isInteger(backendPort)||backendPort<1||backendPort>65535)throw Error('Invalid runtime port');
  const server=createServer({headersTimeout:10000,requestTimeout:12000},async (req,res)=>{
    const port=req.socket.localPort;
    const host=webHost+':'+port;
    const read=['GET','HEAD'].includes(req.method);
    if(req.headersDistinct.host?.length!==1||req.headers.host!==host)return reject(res,421);
    if(!ready())return reject(res,503,'service_unavailable');
    const path=req.url.split('?',1)[0];
    if(path.startsWith('/v1/')){
      if(!apiTarget.test(req.url))return reject(res,404);
      if(!read&&!['PUT','POST','DELETE'].includes(req.method))return reject(res,405,'method_not_allowed');
      const origins=req.headersDistinct.origin;
      if((!read||origins)&&(origins?.length!==1||origins[0]!=='http://'+host))return reject(res,403,'forbidden');
      const site=req.headers['sec-fetch-site'];
      if(site&&site!=='same-origin'&&site!=='none')return reject(res,403,'forbidden');
      return proxy(req,res,backendPort,port);
    }
    if(!read)return reject(res,405,'method_not_allowed');
    const route=resolveRoute('https://id.spyder.ac'+path);
    const file=assets.get(path)??(routes.has(route?.key)||localEntry.has(path)||scanId(path)?shell:null);
    if(!file)return reject(res,404);
    try {
      const data=await readFile(file);
      res.writeHead(200,{...isolation,'content-security-policy':webPolicy,
        'content-type':mime[extname(file.pathname)],'content-length':data.length});
      res.end(req.method==='HEAD'?undefined:data);
    } catch {
      reject(res,503,'service_unavailable');
    }
  });
  server.maxConnections=64;
  return server;
}

async function listen(server,port) {
  server.listen(port,loopback);
  await once(server,'listening');
  return server.address().port;
}

function binaryPath(){
  const target=process.env.CARGO_TARGET_DIR||join(root,'id-backend','target');
  const file='spyder-id-runtime'+(process.platform==='win32'?'.exe':'');
  return resolve(process.env.SPYDER_RUNTIME_BIN||join(target,'debug',file));
}

async function storage(dir){
  if(!isAbsolute(dir))throw Error('SPYDER_DATA_DIR должен указывать на абсолютный путь');
  const repo=await realpath(root);
  const check=path=>{
    const rel=relative(repo,path);
    if(rel!=='..'&&!rel.startsWith('..'+sep)&&!isAbsolute(rel))throw Error('Каталог данных должен находиться вне репозитория');
  };
  check(dir);
  await mkdir(dir,{mode:0o700,recursive:true});
  check(await realpath(dir));
  const info=await lstat(dir);
  if(!info.isDirectory()||(process.platform!=='win32'&&(info.mode&0o077)!==0)){
    throw Error('Для данных нужен отдельный личный каталог с правами 0700');
  }
  return dir;
}

function waitForBind(child,backendPort){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>done(new Error('Превышено время ожидания Rust API')),15000);
    let pending='';
    function done(error){
      clearTimeout(timer);
      child.removeListener('exit',exit);
      child.removeListener('error',exit);
      child.stdout.removeListener('data',inspect);
      child.stdout.resume();
      if(error)reject(error);
      else resolve();
    }
    function exit(){done(new Error('Rust API не запустился. Проверьте сборку, порт и каталог данных'));}
    function inspect(chunk){
      pending=(pending+chunk).slice(-1024);
      if(pending.includes('listening on '+loopback+':'+backendPort+'\n'))done();
    }
    child.once('exit',exit);
    child.once('error',exit);
    child.stdout.on('data',inspect);
  });
}

export async function launch({port=4174,dataDir=process.env.SPYDER_DATA_DIR||join(homedir(),'.spyder-id')}={}){
  if(!Number.isInteger(port)||port<0||port===80||port>65535)throw Error('Неверный порт');
  const executable=binaryPath();
  await access(executable,constants.X_OK).catch(()=>{
    throw Error('Сначала соберите сервер в id-backend командой cargo build --locked');
  });
  await storage(dataDir);
  let ready=false;
  // Reserve an OS-assigned port for Rust. Wait for this exact child's bind notification before proxying.
  const probe=createServer((req,res)=>reject(res,503,'service_unavailable'));
  let backendPort=await listen(probe,0);
  while(backendPort===port){
    await new Promise(resolve=>probe.close(resolve));
    backendPort=await listen(probe,0);
  }
  const webHost=process.env.SPYDER_DEV_HOST==="localhost"?"localhost":loopback;
  const server=createGateway(backendPort,()=>ready,webHost);
  let webPort;
  try {
    webPort=await listen(server,port);
  } finally {
    await new Promise(resolve=>{
      probe.close(resolve);
      probe.closeAllConnections();
    });
  }
  const origin='http://'+webHost+':'+webPort;
  let child;
  try {
    child=spawn(executable,['serve'],{
      stdio:['ignore','pipe','inherit'],
      env:{...process.env,SPYDER_ENV:'dev',SPYDER_PORT:String(backendPort),SPYDER_WEB_ORIGIN:origin,
        SPYDER_DATA_DIR:dataDir,SPYDER_TEST_FIXTURES:'0'}
    });
  } catch(error){
    server.close();
    server.closeAllConnections();
    throw error;
  }
  const stopped=new Promise(resolve=>child.once('close',()=>{
    ready=false;
    server.close();
    server.closeAllConnections();
    resolve();
  }));
  const close=async ()=>{
    ready=false;
    server.close();
    server.closeAllConnections();
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
    const timer=setTimeout(()=>child.kill('SIGKILL'),9000);
    await stopped;
    clearTimeout(timer);
  };
  try {
    await waitForBind(child,backendPort);
    ready=true;
    return {origin,close,stopped};
  } catch(error){
    await close();
    throw error;
  }
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {
    const app=await launch({port:Number(process.argv[2]??4174)});
    let shuttingDown=false;
    const stop=()=>{shuttingDown=true;void app.close();};
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    console.log('Spyder ID · '+app.origin+'/');
    await app.stopped;
    if(!shuttingDown)throw Error('Rust API завершил работу');
  } catch(error){
    console.error(error.code==='EADDRINUSE'?'Порт занят. Укажите другой порт после connected.mjs':error.message);
    process.exitCode=1;
  }
}
