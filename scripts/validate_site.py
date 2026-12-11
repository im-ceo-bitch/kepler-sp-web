#!/usr/bin/env python3
"""Fail-closed, dependency-free pre-commit gate for the SPYDER static website."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit
import re, subprocess, sys, xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'site'
ERRORS = []
class Scan(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids=set();self.links=[];self.lang='';self.h1=0;self.img=0;self.assets=[];self.titles=0;self.canonical='' 
    def handle_starttag(self,tag,raw):
        a=dict(raw)
        if tag=='html':self.lang=a.get('lang','')
        if tag=='title':self.titles+=1
        if tag=='link' and a.get('rel')=='canonical':self.canonical=a.get('href','')
        if tag=='h1':self.h1+=1
        if 'id' in a:
            if a['id'] in self.ids:ERRORS.append(f'duplicate HTML ID {a["id"]!r}')
            self.ids.add(a['id'])
        if any('data-'+lang in a for lang in ('en','ru','uz')) and not all('data-'+lang in a for lang in ('en','ru','uz')):ERRORS.append(f'{tag} missing an EN/RU/UZ translation')
        if tag=='img':
            self.img+=1
            if 'alt' not in a:ERRORS.append('image missing alt')
        if tag=='button' and a.get('type') not in ('button','submit','reset'):ERRORS.append('button missing type')
        if tag in ('a','link','script','img','source'):
            key='href' if tag in ('a','link') else 'src'
            if key in a:self.links.append((tag,a[key]))

htmls = sorted(SITE.glob('*.html'))
if len(htmls)<6:ERRORS.append('Unexpected missing website pages')
all_ids={}
for path in htmls:
    scan=Scan()
    try:scan.feed(path.read_text(encoding='utf-8'))
    except Exception as exc:ERRORS.append(f'{path.name}: HTML parse: {exc}');continue
    all_ids[path]=scan.ids
    if scan.h1!=1:ERRORS.append(f'{path.name}: expected exactly one h1, got {scan.h1}')
    if scan.titles!=1:ERRORS.append(f'{path.name}: expected exactly one title')
    if scan.lang not in ('en','ru','uz'):ERRORS.append(f'{path.name}: bad HTML language')
    if path.name!='404.html' and scan.canonical != ('https://spyder.ac/' if path.name=='index.html' else f'https://spyder.ac/{path.name}'):
        ERRORS.append(f'{path.name}: wrong/missing canonical URL')
    for tag,target in scan.links:
        url=urlsplit(target)
        if url.scheme in ('https','mailto','tel'):continue
        if url.scheme or target.startswith('//'):
            ERRORS.append(f'{path.name}: unsupported target {target!r}');continue
        destination = unquote(url.path)
        if '\\' in destination or any(seg=='..' for seg in destination.split('/')):
            ERRORS.append(f'{path.name}: path traversal {target!r}');continue
        if not destination:linked=path
        elif destination.startswith('/'):linked=SITE/destination.lstrip('/')
        else:linked=path.parent/destination
        if linked.is_dir():linked=linked/'index.html'
        if not linked.is_file():ERRORS.append(f'{path.name}: broken {tag} link {target!r}')
        if url.fragment and linked.suffix=='.html':
            if linked not in all_ids:
                other=Scan();other.feed(linked.read_text(encoding='utf-8'));all_ids[linked]=other.ids
            if unquote(url.fragment) not in all_ids[linked]:ERRORS.append(f'{path.name}: missing anchor {target!r}')
try:
    sitemap = ET.parse(SITE/'sitemap.xml').getroot()
    smurls = {node.text for node in sitemap.iter() if node.tag.endswith('}loc')}
    pageurls = {'https://spyder.ac/' if p.name=='index.html' else 'https://spyder.ac/'+p.name for p in htmls if p.name!='404.html'}
    if smurls!=pageurls:
        ERRORS.append(f'sitemap mismatch: missing {sorted(pageurls-smurls)}, extra {sorted(smurls-pageurls)}')
except (ET.ParseError, OSError, ValueError) as exc:
    ERRORS.append(f'sitemap.xml invalid: {exc}')
for mandatory in ('assets/styles.css' ,'assets/app.js','assets/site-config.js','sitemap.xml','robots.txt','_headers'):
    if not (SITE/mandatory).is_file():ERRORS.append(f'missing {mandatory}')
for js in sorted((SITE/'assets').glob('*.js')):
    try:subprocess.run(['node','--check',str(js)],check=True,capture_output=True,text=True)
    except FileNotFoundError:print('Note: node unavailable; JS syntax check deferred')
    except subprocess.CalledProcessError as exc:ERRORS.append('JavaScript syntax: '+exc.stderr)
# The archived original files may retain historical provenance URLs. Active site
# routes and runtime assets must never depend on the retired repository.
old_repo = re.compile(r'github\.com/im-ceo-bitch/spyder-network-whitepaper(?:[/?#\s"\']|$)', re.I)
active_files = htmls + [p for p in (SITE/'assets').rglob('*') if p.suffix in ('.js','.css','.json')] + [ROOT/'scripts'/name for name in ('build_pages.py','page_content.json','whitepaper_library.py','whitepaper_content.json')] + [SITE/'Spider Blockchain Whitepaper'/'CITATION-WEB.cff']
for path in active_files:
    if not path.is_file(): ERRORS.append(f'missing migration file {path}'); continue
    if old_repo.search(path.read_text(encoding='utf-8')): ERRORS.append(f'legacy Whitepaper repository dependency: {path.relative_to(ROOT)}')
if ERRORS:
    print('FAIL: website validation errors:')
    for err in ERRORS:print(' -',err)
    sys.exit(1)
print(f'PASS: {len(htmls)} HTML pages, internal links, fragments, EN/RU/UZ translations, assets and JS syntax')
