#!/usr/bin/env python3
"""Generate consistent static header menu and footer for all CEO pages.
Run after editing the shared templates in this file. BeautifulSoup4 is required for authoring only.
"""
from pathlib import Path
from html import escape
from bs4 import BeautifulSoup
ROOT=Path(__file__).resolve().parents[1]/'site/ceo'
def t(en,ru,uz):
    return '<span '+ ' '.join(f'data-{l}="{escape(v,quote=True)}"' for l,v in zip(('en','ru','uz'),(en,ru,uz)))+'>'+escape(en)+'</span>'
def link(href, labels, cls=''):
    return f'<a href="{escape(href,quote=True)}"'+(f' class="{cls}"' if cls else '')+'>'+t(*labels)+'</a>'
NAV=[('products',('My products','Мои продукты','Mahsulotlarim')),('work',('Client work','Заказные работы','Mijoz loyihalari')),('expertise',('Expertise','Экспертиза','Tajriba')),('comparisons',('Research','Исследования','Tadqiqot')),('about',('About me','Обо мне','Men haqimda')),('contact',('Work together','Сотрудничество','Hamkorlik'))]
def footer(base,asset,home):
    anchor='' if home else base
    services=[('redesign',('Product design','Дизайн продукта','Mahsulot dizayni')),('website',('Web development','Веб-разработка','Veb dasturlash')),('app',('Native apps','Нативные приложения','Nativ ilovalar')),('ai',('AI integration','Интеграция ИИ','AI integratsiyasi'))]
    sections=[(('Portfolio','Портфолио','Portfolio'),[link(anchor+'#'+k,v) for k,v in NAV[:4]]), (('Services','Услуги','Xizmatlar'),[link(base+'?service='+k+'#brief-builder',v) for k,v in services]), (('About','Информация','Ma’lumot'),[link(anchor+'#about',NAV[4][1]),link(anchor+'#contact',NAV[5][1]),link(('' if home else '../')+'./proposal/index.html',('Personal proposals','Персональные предложения','Shaxsiy takliflar')),link('https://spyder.ac/',('Spyder Network ↗','Spyder Network ↗','Spyder Network ↗'))]), (('Trust & documents','Доверие и документы','Ishonch va hujjatlar'),[link(anchor+'#trust-title',('Working principles','Принципы сотрудничества','Hamkorlik tamoyillari')),link(anchor+'#brief-data',('Brief & data handling','Бриф и обработка данных','Brif va ma’lumotlar')),link('https://spyder.ac/whitepaper.html',('Spyder Whitepaper ↗','Spyder Whitepaper ↗','Spyder Whitepaper ↗'))])]
    groups=''.join('<div class="footer-group"><h3>'+t(*head)+'</h3>'+''.join(items)+'</div>' for head,items in sections)
    contacts=link('tel:+998508898845',('Call · +998 50 889 88 45','Звонок · +998 50 889 88 45','Qo‘ng‘iroq · +998 50 889 88 45'))+ '<a href="https://wa.me/998508898845" target="_blank" rel="noopener noreferrer">WhatsApp Business ↗</a><a href="https://t.me/SaudiClub966" target="_blank" rel="noopener noreferrer">Telegram ↗</a>'
    return '<footer class="ceo-footer"><div class="shell footer-layout"><div class="footer-invite"><div><h2>'+t('Your vision. My expertise.','Ваше видение. Моя экспертиза.','Sizning g‘oyangiz. Mening tajribam.')+'</h2><p>'+t('From the first idea to a complete digital product.','От первой идеи до полноценного цифрового продукта.','Ilk g‘oyadan to‘liq raqamli mahsulotgacha.')+'</p></div>'+link(anchor+'#contact',('Discuss a project ↗','Обсудить проект ↗','Loyihani muhokama qilish ↗'),'footer-cta')+'</div><div class="footer-brandline"><a class="brand" href="'+base+'"><img alt="" width="28" height="28" src="'+asset+'spyder-symbol-white.png"/>spyder CEO</a><p>Aziz Kodirov · Founder &amp; Digital Product Architect</p></div><nav class="footer-grid" aria-label="Footer">'+groups+'</nav><div class="footer-connect"><h3>'+t('Direct contact','Прямая связь','Bevosita aloqa')+'</h3><div>'+contacts+'</div></div><div class="footer-bottom"><small>© 2026 Aziz Kodirov</small><div class="footer-languages" aria-label="Language"><button type="button" data-footer-lang="en">EN</button><button type="button" data-footer-lang="ru">RU</button><button type="button" data-footer-lang="uz">UZ</button></div>'+link('#page-start',('Back to top ↑','Наверх ↑','Yuqoriga ↑'))+'</div><p class="footer-signature">Designed with purpose. Engineered with precision.</p></div></footer>'
for path in sorted(ROOT.rglob('*.html')):
    soup=BeautifulSoup(path.read_text(),'html.parser');home=path.parent==ROOT;asset='./assets/' if home else '../assets/';base='./index.html' if home else '../index.html'
    # All links use explicit index.html so they work at both /ceo/ and custom-domain root.
    soup.body['id']='page-start';anchor='' if home else base
    for old in soup.select('link[href$="refined.css"],script[src$="refined.js"],.ceo-menu'):old.decompose()
    soup.head.append(soup.new_tag('link',rel='stylesheet',href=asset+'refined.css'))
    soup.head.append(soup.new_tag('script',src=asset+'refined.js',defer=''))
    # Retain the approved action stylesheet after legacy chrome overrides.
    for old in soup.select('link[href$="capsules-21.css"]'):old.decompose()
    if (ROOT/'assets/capsules-21.css').is_file():soup.head.append(soup.new_tag('link',rel='stylesheet',href=asset+'capsules-21.css'))
    menu='<details class="ceo-menu"><summary aria-label="Menu / Меню / Menyu"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 8h16M4 16h16"/></svg></summary><nav class="ceo-menu-list" aria-label="Navigation">'+''.join(link(anchor+'#'+k,v) for k,v in NAV)+link(anchor+'#brief-builder',('Start a brief','Подготовить бриф','Brif tayyorlash'),'menu-brief')+link('https://spyder.ac/',('Spyder Network ↗','Spyder Network ↗','Spyder Network ↗'))+'</nav></details>'
    soup.select_one('.top-right').append(BeautifulSoup(menu,'html.parser'))
    soup.footer.replace_with(BeautifulSoup(footer(base,asset,home),'html.parser'))
    if home:
        for el in soup.select('details > p[data-en]'):
            if el['data-en'].startswith('The page keeps the draft in memory only.'):el.parent['id']='brief-data'
    if home and not soup.select_one('.ceo-workspace'):
        sw=soup.select_one('.switch-wrap');workspace=soup.new_tag('div',attrs={'class':'ceo-workspace'});sw.insert_before(workspace);workspace.append(sw.extract());
        for panel in soup.select('.portfolio-panel'):workspace.append(panel.extract())
    path.write_text(str(soup),encoding='utf-8')
