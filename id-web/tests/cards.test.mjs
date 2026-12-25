import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardToken,scanId,profileURL,physicalURL,qrFor,ndefURI,formatFor,printPDF,publishedCard,validLabel } from '../src/core/cards.mjs';
import { cardCenter,cardShareURL } from '../src/ui/card-center.mjs';
import { createClient } from '../src/core/client.mjs';
import { strings } from '../src/core/strings.mjs';

const origin='http://127.0.0.1:4174',id='0123456789abcdef'.repeat(2);
const snapshot={handle:'aziz',space:'auto',content:{title:'Umar Auto',template:'Corporate',kind:'business',studio:{showContacts:false,sections:[{kind:'person',title:'Александр',role:'Менеджер',phone:'+998901234567'}]}}};
const pub=publishedCard(snapshot);
const s={spaceId:'space-1',handle:'aziz',slug:'auto',isDefault:false,owner:true,archived:false,title:'Draft',
  version:2,visibility:'public',publication:{version:1,visibility:'public'},
  permissions:['edit','publish'],content:{title:'DRAFT-SECRET',kind:'business',template:'Executive',phone:'+12025550186'}};
const state={space:s,spaces:[s],cardId:s.spaceId,cardOrigin:origin,cardRecord:{spaceId:s.spaceId,card:pub,links:[{id,label:'NFC <x>',revoked:false}]},cardPrefs:{target:id},cardMode:'virtual',page:'cards'};
test('card links are restricted to an approved origin and an exact space or opaque ID',()=>{
  assert.equal(profileURL(origin,pub),origin+'/@aziz/auto');
  assert.equal(physicalURL(origin,id),origin+'/c/'+id);
  assert.equal(physicalURL('http://localhost:4174',id),'http://localhost:4174/c/'+id);
  assert.equal(scanId('/c/'+id),id);
  for(const bad of ['../c/'+id,'/c/'+id+'/','/c/'+id+'?x','/c/'+id.toUpperCase()])assert.equal(scanId(bad),null);
  assert.ok(cardToken(id));
  for(const bad of ['https://evil.example','http://localhost.evil.example:4174','https://id.spyder.ac.evil.example','https://id.spyder.ac@evil.example'])assert.throws(()=>physicalURL(bad,id));
  assert.throws(()=>profileURL(origin,{handle:'api',slug:'auto'}));
  assert.throws(()=>qrFor(origin+'/v1/session'));
  assert.ok(validLabel('  Карта  '));assert.ok(!validLabel('  ')&&!validLabel('x\n')); // trimming leading/trailing whitespace is allowed
  assert.ok(!validLabel('A\nB')&&!validLabel('x'.repeat(61)));
});
test('QR uses complete bounded URL with finder patterns and standard NDEF URI prefix',()=>{
  const url=physicalURL(origin,id),matrix=qrFor(url);
  assert.ok(matrix.length>=21&&matrix.length<=65);
  assert.ok(matrix.every(row=>row.length===matrix.length&&row.every(x=>typeof x==='boolean')));
  for(const [r,c] of [[0,0],[matrix.length-7,0],[0,matrix.length-7]]){
    assert.deepEqual(matrix.slice(r,r+7).map(row=>row.slice(c,c+7).map(Number).join('')),['1111111','1000001','1011101','1011101','1011101','1000001','1111111']);
  }
  for(const sample of [url,physicalURL('https://id.spyder.ac',id)]){
    const n=ndefURI(sample);
    assert.deepEqual([...n.slice(0,2)],[0xd1,1]);assert.equal(n[2],n.length-4);assert.equal(n[3],0x55);
    assert.equal((n[4]===4?'https://':'http://')+new TextDecoder().decode(n.slice(5)),sample);
  }
});
test('virtual, physical, print and share screens choose only the published destination',()=>{
  for(const lang of ['ru','en','uz']){
    for(const page of ['cards','print','share']){
      const html=cardCenter({...state,page},strings(lang));
      assert.equal((html.match(/<h1>/g)||[]).length,1);
      assert.ok(!html.includes('DRAFT-SECRET')&&!html.includes('+12025550186'));
      assert.ok(html.includes('Umar Auto'));
    }
    const html=cardCenter({...state,cardMode:'physical'},strings(lang));
    assert.ok(html.includes('NFC &lt;x&gt;')&&html.includes(origin+'/c/'+id));
    assert.ok(html.includes('data-card-action="ndef"'));
  }
  assert.equal(cardShareURL(state,s,origin,'virtual'),origin+'/@aziz/auto');
  assert.equal(cardShareURL(state,s,origin,'print'),origin+'/c/'+id);
  assert.equal(cardShareURL({...state,cardRecord:{...state.cardRecord,links:[{id,revoked:true}]}},s,origin,'physical'),null);
  const closed={...state,cardRecord:{spaceId:s.spaceId,card:null,links:[]}};
  assert.equal(cardShareURL(closed,s,origin,'print'),null);
  assert.ok(/data-card-action="pdf"[^>]*disabled/.test(cardCenter({...closed,page:'print'},strings('ru'))));
  const collaborator={...state,spaces:[{...s,owner:false}],cardMode:'physical'};
  assert.ok(!cardCenter(collaborator,strings('ru')).includes('id="card-issue"'));
});
test('print PDF contains two pages, exact physical boxes and xref offsets',async()=>{
  const jpeg=Uint8Array.from([255,216,255,217]); // structure test; actual image rendering verified in WebKit
  for(const name of ['nfc','classic','euro']){
    const format=formatFor(name),pdf=printPDF(format,jpeg,jpeg),bytes=new Uint8Array(await pdf.arrayBuffer()),str=new TextDecoder('latin1').decode(bytes);
    assert.ok(str.startsWith('%PDF-1.4'));
    assert.ok(str.includes('/Count 2'));
    assert.equal((str.match(/\/TrimBox/g)||[]).length,2);
    assert.equal((str.match(/\/BleedBox/g)||[]).length,2);
    assert.ok(str.includes('/Width '+format.width+' /Height '+format.height));
    const xref=Number(str.match(/startxref\n(\d+)/)[1]);assert.equal(str.slice(xref,xref+4),'xref');
    const offsets=str.slice(xref).split('\n').slice(3,11).map(x=>Number(x.slice(0,10)));
    offsets.forEach((off,i)=>assert.ok(str.slice(off).startsWith((i+1)+' 0 obj')));
  }
  assert.throws(()=>printPDF({...formatFor('nfc'),w:800},jpeg,jpeg));
});
test('client uses authentication and CSRF for owner-only card commands, guest resolve omits cookie',async()=>{
  const calls=[],api=createClient(async(path,options)=>{
    calls.push({path,options});
    return path==='/v1/session'?Response.json({userId:'u1',handle:'aziz',csrfToken:'CSRF'}):
      options.method==='DELETE'?new Response(null,{status:204}):Response.json({id});
  });
  await assert.rejects(api.issueCard('s1','label'),{status:401});
  await api.session();await api.cards('s1');await api.issueCard('s1','label');await api.revokeCard('s1',id);await api.resolveCard(id);
  assert.equal(calls[2].options.headers['X-CSRF-Token'],'CSRF');
  assert.equal(calls[3].options.method,'DELETE');
  assert.equal(calls[4].path,'/v1/public/cards/'+id);
  assert.equal(calls[4].options.credentials,'omit');
  assert.equal(calls[4].options.headers['X-CSRF-Token'],undefined);
});

test('silent video containers use bounded samples and checked WebP frame headers',async()=>{
  const {muxMP4,muxWebM,webpVP8}=await import('../src/core/video.mjs');
  const sample=Uint8Array.from([0,0,0,0x9d,1,0x2a,2,0,2,0]);
  const riff=Uint8Array.from([82,73,70,70,22,0,0,0,87,69,66,80,86,80,56,32,10,0,0,0,...sample]);
  assert.deepEqual(webpVP8(riff,2,2),sample);
  assert.throws(()=>webpVP8(riff,3,2));
  const samples=Array.from({length:96},(_,i)=>({timestamp:Math.round(i*1e6/24),key:i%24===0,data:sample}));
  const webm=muxWebM(samples,2,2,24);
  assert.equal(webm.type,'video/webm');
  assert.deepEqual([...new Uint8Array(await webm.slice(0,4).arrayBuffer())],[0x1a,0x45,0xdf,0xa3]);
  const mp4=muxMP4(samples,2,2,24,Uint8Array.from([1,0,0,0,0,0,0]));
  assert.equal(mp4.type,'video/mp4');
  const str=new TextDecoder().decode(await mp4.arrayBuffer());
  for(const atom of ['ftyp','mdat','moov','avcC','stsz','stco','stss'])assert.ok(str.includes(atom),atom);
  assert.throws(()=>muxWebM(samples.slice(1),2,2,24));assert.throws(()=>muxMP4(samples,3000,2,24,new Uint8Array(8)));
});
