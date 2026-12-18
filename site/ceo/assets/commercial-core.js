/* Shared, side-effect-free commercial context. No network or client data storage. */
(function(g){'use strict';
const projects=Object.freeze({
  iumrah:Object.freeze(['iumrah','platform']),
  'iumrah-business':Object.freeze(['iumrah Business','platform']),
  'kepler-engine':Object.freeze(['Kepler Engine','platform']),
  kelvin:Object.freeze(['Kelvin Passwords','ai']),
  spyder:Object.freeze(['Spyder Chain','platform']),
  'spyder-messenger':Object.freeze(['Spyder Messenger','app']),
  spector:Object.freeze(['Spector','app']),
  showroom:Object.freeze(['Auto Sale Umar','website'])
});
const services=Object.freeze(['audit','redesign','website','app','mvp','ai','platform','partnership']);
const langs=['en','ru','uz'];
const comparisons=Object.freeze({
 identity:['Digital identity','Цифровая идентификация','Raqamli identifikatsiya'],
 vault:['Private information','Конфиденциальные данные','Maxfiy ma’lumotlar'],
 travel:['Travel platforms','Туристические платформы','Sayohat platformalari'],
 messenger:['Messaging','Мессенджеры','Messenjerlar'],
 chain:['Blockchain','Блокчейн','Blokcheyn'],
 os:['Operating systems','Операционные системы','Operatsion tizimlari'],
 auto:['Automotive software','Автомобильное ПО','Avtomobil dasturlari']
});
const comparePrefix=['Comparison reference: ','Сравнение-ориентир: ','Taqqoslash namunasi: '];
const labels={
 en:['Hello! I would like to discuss a project.','Reference project: ','Proposal reference: ','Service: ','My project:'],
 ru:['Здравствуйте! Хочу обсудить проект.','Проект-ориентир: ','Номер предложения: ','Услуга: ','Моя задача:'],
 uz:['Assalomu alaykum! Loyihani muhokama qilmoqchiman.','Namuna loyiha: ','Taklif raqami: ','Xizmat: ','Mening vazifam:']
};
function context(search=''){
 const p=new URLSearchParams(search),slug=p.get('project'),project=Object.prototype.hasOwnProperty.call(projects,slug)?slug:'';
 const service=services.includes(p.get('service'))?p.get('service'):project?projects[project][1]:'';
 const proposal=/^[a-f0-9]{32}$/.test(p.get('proposal')||'')?p.get('proposal'):'';
 const comparison=project&&Object.prototype.hasOwnProperty.call(comparisons,p.get('compare'))?p.get('compare'):'';
 return Object.freeze({project,service,proposal,comparison});
}
function localizedContext(c,lang){
 const l=labels[langs.includes(lang)?lang:'en'],out=[];
 if(Object.prototype.hasOwnProperty.call(projects,c.project))out.push(l[1]+projects[c.project][0]);
 if(Object.prototype.hasOwnProperty.call(projects,c.project)&&Object.prototype.hasOwnProperty.call(comparisons,c.comparison)){const i=Math.max(0,langs.indexOf(lang));out.push(comparePrefix[i]+comparisons[c.comparison][i]);}
 if(/^[a-f0-9]{32}$/.test(c.proposal||''))out.push(l[2]+c.proposal);
 return out;
}
function message(c,lang,serviceLabel,description){
 const l=labels[langs.includes(lang)?lang:'en'],lines=[l[0],...localizedContext(c,lang)];
 if(typeof serviceLabel==='string'&&serviceLabel.trim())lines.push(l[3]+serviceLabel.trim().slice(0,140));
 if(typeof description==='string'&&description.trim())lines.push('',l[4],description.trim().slice(0,700));
 return lines.join('\n');
}
function whatsapp(number,text){
 if(typeof number!=='string'||!/^\d{8,15}$/.test(number)||typeof text!=='string')return '';
 const url='https://wa.me/'+number+'?text='+encodeURIComponent(text.toWellFormed?text.toWellFormed():text.replace(/[\uD800-\uDFFF]/gu,'\uFFFD'));
 return url.length<=6000?url:'';
}
function telegram(user){
 return typeof user==='string'&&/^[A-Za-z0-9_]{5,32}$/.test(user)?'https://t.me/'+user:'';
}
function mergeNote(previous,quick,limit=3000){
 const a=String(previous||''),b=String(quick||'').trim();
 if(!b||a.trim()===b||a.split('\n\n').includes(b)||a.endsWith('\n\n'+b))return {ok:true,value:a};
 const merged=a.trim()?a+'\n\n'+b:b;
 return merged.length<=limit?{ok:true,value:merged}:{ok:false,value:a};
}
const api=Object.freeze({projects,services,context,localizedContext,message,whatsapp,telegram,mergeNote});
if(typeof module!=='undefined')module.exports=api;else g.CommercialCore=api;
})(globalThis);
