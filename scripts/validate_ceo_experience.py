#!/usr/bin/env python3
"""Verify the Product Experience capture manifest, exact bytes, sources and case links."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit
import hashlib,json

root=Path(__file__).resolve().parents[1]/'site/ceo'
assets=root/'assets/showcase/evidence'
manifest=json.loads((assets/'manifest.json').read_text())
class Page(HTMLParser):
    def __init__(self):super().__init__();self.ids=set();self.src=[];self.href=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if 'id' in a:self.ids.add(a['id'])
        if tag=='img' and 'src' in a:self.src.append(a['src'])
        if tag=='a' and 'href' in a:self.href.append(a['href'])
def parse(path):
    p=Page();p.feed(path.read_text());return p
cases={p.stem:parse(p) for p in (root/'projects').glob('*.html')}
home=parse(root/'index.html')
assert len(cases)==8
for slug,p in cases.items():
    assert 'experience' in p.ids,(slug,'missing section')
    assert '#experience' in p.href or slug=='spector',(slug,'missing experience shortcut')
    assert f'./projects/{slug}.html#experience' in home.href,(slug,'missing home shortcut')
files=set()
for entry in manifest:
    filename=entry['file'];url=entry['source'];path=assets/filename
    assert filename not in files and path.parent==assets and filename.endswith('.jpg')
    files.add(filename)
    assert urlsplit(url).scheme=='https'
    data=path.read_bytes()
    assert data[:2]==b'\xff\xd8' and data[-2:]==b'\xff\xd9',filename
    assert hashlib.sha256(data).hexdigest()==entry['sha256'],filename
    assert entry['width']>0 and entry['height']>0 and entry['limitations'] and entry['caption']
    page=cases[entry['case']]
    ref='../assets/showcase/evidence/'+filename
    assert ref in page.src and ref in page.href and url in page.href,(filename,'missing gallery or source')
assert files=={p.name for p in assets.glob('*.jpg')}
assert len(files)==12
assert any(x['kind'].startswith('App Store listing') for x in manifest)
assert all(x['kind']=='Public demo · sample data' for x in manifest if x['case']=='kepler-engine')
assert cases['iumrah-business'].src==[s for s in cases['iumrah-business'].src if '/evidence/' not in s], 'Business cannot advertise unverified capture'
print(f'PASS: {len(cases)} experience sections, {len(files)} exact captures with provenance, source links and 8 home shortcuts')
