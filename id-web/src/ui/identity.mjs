import { escapeText as esc } from './design.mjs';
import { cardView } from './views.mjs';

const form=(id,body)=>`<form id="ui-${id}" class="fields identity-form">${body}<p class="feedback" role="alert" tabindex="-1"></p></form>`;
const input=(t,key,name,attrs='',value='')=>`<label>${t(key)}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const submit=(t,key)=>`<button class="pill red" type="submit">${t(key)}</button>`;
const action=(t,key,act,value='',disabled=false)=>`<button type="button" class="pill soft" data-id-action="${act}" data-id="${esc(value)}" ${disabled?'disabled':''}>${t(key)}</button>`;
const link=(t,key,href)=>`<a href="${esc(href)}" class="pill soft">${t(key)}</a>`;
const handle=t=>input(t,'username','handle','required maxlength="63" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="aziz"');
const title=t=>input(t,'displayName','title','required maxlength="120" autocomplete="name"');
const label=t=>input(t,'uiKeyLabel','label','required maxlength="80"','Spyder');
const flowId=t=>input(t,'uiFlow','flowId','required minlength="64" maxlength="64" autocapitalize="none" spellcheck="false"');
const date=(s,lang)=>s?esc(new Date(s*1000).toLocaleString(({ru:'ru-RU',en:'en-US',uz:'uz-UZ'})[lang])):'—';
const providers=(st,t)=>`<div class="identity-providers">${['google','apple'].map(p=>action(t,p==='google'?'uiGoogle':'uiApple','provider',p,!st.identityCaps?.[p])).join('')}${action(t,'uiEmail','mode','email',!st.identityCaps?.email)}</div>`;
const unavailable=(st,t)=>['google','apple','email'].some(p=>!st.identityCaps?.[p])?`<p class="server-note">${t('uiOptionalUnavailable')}</p>`:'';
const emailForm=(st,t)=>st.identityFlow?form('email-finish',input(t,'uiCode','code','required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"')+submit(t,'uiVerifyCode')+(st.identityCaps?.commercial?action(t,'uiResendCode','resend'):'')):form('email-start',input(t,'email','email','type="email" required maxlength="254" autocomplete="email"')+submit(t,'uiSendCode'));
const art=t=>`<div class="identity-art"><div class="identity-halo"></div>${cardView({connected:true,name:'Aziz Kodirov',path:'/@aziz',template:'Executive'},t)}<p>${t('uiOneIdentity')}</p></div>`;
function commercialEntry(st,t){
  const mode=st.identityMode;
  const setup=mode==='providerCreate';
  const mail=mode==='email';
  const heading=setup?'uiCreate':mail?'uiEmail':'uiSpyder';
  const body=setup
    ?`<p>${t('uiNewExplicit')}</p>`+form('provider-create',handle(t)+submit(t,'uiCreate'))
    :mail?emailForm(st,t):providers(st,t)+unavailable(st,t);
  const back=setup||mail?action(t,'back','mode','choose'):'';
  return `<main class="wrap identity-entry">${art(t)}<section class="identity-panel"><h1>${t(heading)}</h1>${body}${back}<p class="feedback" role="alert" tabindex="-1"></p></section></main>`;
}
export function identityEntry(st,t){
  if(st.identityCaps?.commercial)return commercialEntry(st,t);
  const mode=st.identityMode||'create',pair=st.identityPair;
  let body;
  if(mode==='login') body=form('passkey-login',handle(t)+submit(t,'uiPasskeyLogin'))+action(t,'uiOtherDevice','mode','pair');
  else if(mode==='email')body=emailForm(st,t);
  else if(mode==='pair')body=pair?`<div class="identity-code"><p>${t('uiPairInstruction')}</p><code>${esc(pair.flowId)}</code>${action(t,'copy','copy',pair.flowId)}</div>`+form('pair-claim',submit(t,'uiClaim')):form('pair-start',handle(t)+submit(t,'uiOtherDevice'));
  else if(mode==='providerCreate')body=`<p>${t('uiNewExplicit')}</p>`+form('provider-create',title(t)+handle(t)+submit(t,'uiCreateDraft'));
  else body=form('create',title(t)+handle(t)+submit(t,'uiCreatePasskey'));
  const heading=mode==='create'?'uiCreate':mode==='providerCreate'?'uiCreateDraft':mode==='email'?'uiEmail':mode==='pair'?'uiOtherDevice':'uiSpyder';
  return `<main class="wrap identity-entry">${art(t)}<section class="identity-panel"><h1>${t(heading)}</h1><p>${t('uiIntro')}</p>${body}
    <div class="identity-divider"></div>${action(t,mode==='create'?'uiSpyder':'uiCreate','mode',mode==='create'?'login':'create')}${providers(st,t)}${unavailable(st,t)}
    <div class="identity-links">${link(t,'uiLegacy','#/legacy/login')}${link(t,'recover','#/recover')}${/^http:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(st.identityCaps?.origin||'')?link(t,'uiLegacyCreate','#/legacy/register'):''}</div><p class="feedback" role="alert" tabindex="-1"></p></section></main>`;
}
export function genesisView(st,t){
  const p=st.identityProfile||{};
  const steps=[['uiStageKey',p.passkey?'uiDone':'uiAwait'],['uiStageIdentity',p.identityOwnership==='key_possession_proven'?'uiProof':'uiUnbound'],['uiStageChain','uiOffline'],['uiStageDevice',p.trustedConnection?'uiAttached':'uiAwait'],['uiStageName',p.chainNameConfirmed?'uiDone':'uiNameLocal'],['uiStageSpace',p.personalSpaceId?'uiDone':'uiAwait'],['uiStageMessaging','uiOffline']];
  return `<div class="identity-genesis"><div class="identity-hero"><span class="identity-mark">SPYDER GENESIS</span><h1>${t('uiGenesis')}</h1><p>${t('uiFree')}</p><strong>@${esc(st.user.handle)}.spyder</strong><p class="server-note">${t('uiNameLocal')}</p></div><ol class="identity-steps">${steps.map(([step,status],i)=>`<li><span class="identity-number">${i+1}</span><div><strong>${t(step)}</strong><p>${t(status)}</p></div><span class="identity-dot" data-state="${['uiDone','uiProof','uiAttached'].includes(status)?'done':'pending'}" aria-hidden="true"></span></li>`).join('')}</ol><p>${t('uiDraftNote')}</p><div class="actions">${p.personalSpaceId?`<a class="pill red" href="#/app/spaces/${esc(p.personalSpaceId)}/edit">${t('uiEditDraft')}</a>`:link(t,'home','#/app')}${link(t,'uiSecurity','#/app/settings/security')}${action(t,'retryNow','refresh')}</div></div>`;
}
export function securityView(st,t){
 const d=st.identitySecurity||{},p=d.profile||{},keys=d.passkeys||[],sessions=d.sessions||[],methods=d.methods||[],events=d.events||[];
 const row=(title,detail,control='')=>`<div class="identity-row"><div><strong>${esc(title)}</strong><p>${detail}</p></div>${control}</div>`;
 if(st.identityCaps?.commercial){
   const active=sessions.find(x=>x.current);
   return `<div class="identity-security"><h1>${t('uiSecurity')}</h1><p>${t('uiCommercialSecurity')}</p>
    <section class="identity-panel"><h2>${t('uiMethods')}</h2>${methods.map(m=>row(m.provider,date(m.createdAt,st.lang),action(t,'revoke','unlink',m.provider,methods.length<2||m.provider===active?.method))).join('')}${providers(st,t)}${st.identityMode==='email'?emailForm(st,t):''}</section>
    <section class="identity-panel"><h2>${t('uiSessions')}</h2>${sessions.map(x=>row(x.method+(x.current?' · '+t('uiCurrent'):''),date(x.expiresAt,st.lang),x.id&&!x.current?action(t,'revoke','revoke-session',x.id):'')).join('')}${action(t,'logoutAll','logout-all')}${action(t,'logout','logout')}</section>
    <section class="identity-panel"><h2>${t('uiEvents')}</h2>${events.map(e=>row(t('uiEvent_'+e.event),date(e.createdAt,st.lang))).join('')||`<p>${t('uiNoEvents')}</p>`}</section>
    <section class="identity-panel"><h2>${t('deleteAccount')}</h2><p>${t('deleteInfo')}</p>${form('account-delete',handle(t)+submit(t,'deleteAccount'))}</section><p class="feedback" role="alert" tabindex="-1"></p></div>`;
 }
 return `<div class="identity-security"><h1>${t('uiSecurity')}</h1><p>${t('uiSecurityIntro')}</p><section class="identity-panel"><h2>${t('uiOwnership')}</h2>${row('@'+st.user.handle,esc(t('uiNameLocal')))}${row(t('uiStageIdentity'),esc(t(p.identityOwnership==='key_possession_proven'?'uiProof':'uiUnbound')))}<p class="server-note">${t('uiRecoveryLimit')}</p>${p.passkey?action(t,p.freshPasskey?'uiVerified':'uiStepup','stepup'):''}${link(t,'uiGenesis','#/start')}</section>
 <section class="identity-panel"><h2>Passkeys</h2>${keys.map(k=>row(k.label, date(k.createdAt,st.lang)+' · '+t(k.revoked?'uiRevoked':'uiAttached'),k.revoked?'':action(t,'revoke','revoke-key',k.id,keys.filter(x=>!x.revoked).length<2))).join('')||`<p>${t('uiNoKeys')}</p>`}${form('passkey-attach',label(t)+(p.legacyCredentials&&!p.passkey?input(t,'key','legacyKey','type="password" required autocomplete="current-password" maxlength="64"'):'')+submit(t,'uiAddKey'))}</section>
 <section class="identity-panel"><h2>${t('uiSessions')}</h2>${sessions.map(x=>row(x.method+' · '+x.channel+(x.current?' · '+t('uiCurrent'):''),date(x.expiresAt,st.lang),x.id&&!x.current?action(t,'revoke','revoke-session',x.id):'')).join('')}${action(t,'uiRotate','rotate')}${action(t,'logoutAll','logout-all')}${action(t,'logout','logout')}</section>
 <section class="identity-panel"><h2>${t('uiMethods')}</h2>${methods.map(m=>row(m.provider,date(m.createdAt,st.lang),action(t,'revoke','unlink',m.provider))).join('')}${providers(st,t)}${unavailable(st,t)}${st.identityMode==='email'?emailForm(st,t):''}<p>${t('uiRecoveryLimit')}</p></section>
 <section class="identity-panel"><h2>${t('uiDevices')}</h2><p>${t('uiDeviceNote')}</p>${form('pair-approve',flowId(t)+submit(t,'uiApprove'))}</section>
 <section class="identity-panel"><h2>${t('uiLegacyProof')}</h2><p>${t('uiLegacyNote')}</p>${st.identityKey?`<div class="identity-code"><code>${esc(st.identityKey.message)}</code>${action(t,'copy','copy',st.identityKey.message)}</div>`+form('key-finish',input(t,'uiSignatureHex','signature','required maxlength="128" minlength="128" spellcheck="false"')+submit(t,'uiVerifyCode')):form('key-start',input(t,'uiPublicHex','publicKey','required maxlength="64" minlength="64" spellcheck="false"')+submit(t,'uiChallenge'))}</section>
 <section class="identity-panel"><h2>${t('uiEvents')}</h2>${events.map(e=>row(t('uiEvent_'+e.event)===('uiEvent_'+e.event)?e.event:t('uiEvent_'+e.event),date(e.createdAt,st.lang))).join('')||`<p>${t('uiNoEvents')}</p>`}</section>
 <section class="identity-panel"><h2>${t('deleteAccount')}</h2><p>${t('deleteInfo')}</p>${form('account-delete',handle(t)+submit(t,'deleteAccount'))}</section><p class="feedback" role="alert" tabindex="-1"></p></div>`;
}
