#!/usr/bin/env python3
"""Verify public data reflects the case pages; check the two commercial paths."""
from pathlib import Path
import json
from validate_ceo_technical import parse, ROOT, CASES, translations
from urllib.parse import urljoin

HOME='https://ceo.spyder.ac/'
home=parse(ROOT/'index.html')
contact=home.find(lambda n:n.attrs.get('id')=='contact')
quick=contact.find(lambda n:n.attrs.get('id')=='quick-contact')
assert quick.tag=='form'
assert quick.attrs.get('autocomplete')=='off'
assert not any(n.attrs.get('name') for n in quick.walk() if n.tag in ('input','select','textarea')), 'Do not allow form fields in query strings'
assert quick.find(lambda n:n.attrs.get('id')=='quick-note').attrs['maxlength']=='700'
assert any(n.attrs.get('id')=='quick-preview' and 'readonly' in n.attrs for n in quick.walk())
for k in ('quick-whatsapp','quick-telegram','quick-copy'):
    b=quick.find(lambda n:n.attrs.get('id')==k)
    assert b.tag=='button' and b.attrs.get('type')=='button'
assert quick.find(lambda n:n.attrs.get('id')=='quick-to-brief').attrs['href']=='#brief-builder'
assert len([n for n in contact.walk() if n.attrs.get('data-step') is not None])==4
assert translations(quick)>=18
assert next(i for i,n in enumerate(contact.walk()) if n.attrs.get('id')=='quick-contact') < next(i for i,n in enumerate(contact.walk()) if n.attrs.get('id')=='brief-builder')
scripts=[n.attrs.get('src') for n in home.walk() if n.tag=='script']
assert scripts.index('./assets/commercial-core.js') < scripts.index('./assets/showcase.js') < scripts.index('./assets/conversion.js') < scripts.index('./assets/quick-contact.js')
assert any(n.attrs.get('href')=='./portfolio.json' for n in home.walk())
data=json.loads((ROOT/'portfolio.json').read_text())
assert data['schema']=='spyder-ceo-portfolio/v1' and data['languages']==['en','ru','uz']
assert len(data['projects'])==8 and {p['id'] for p in data['projects']}==set(CASES)
maturity={'Source reviewed':'source_reviewed','Published design':'published_design','Prototype / design target':'prototype_design_target'}
def loc(n):return {lang:n.attrs['data-'+lang] for lang in data['languages']}
for p in data['projects']:
    slug=p['id']
    d=parse(ROOT/'projects'/f'{slug}.html')
    tech=d.find(lambda n:n.attrs.get('id')=='technical')
    hero=d.find(lambda n:n.hasclass('case-hero'))
    assert p['product_summary']==loc(next(n for n in hero.children if hasattr(n,'tag') and n.tag=='p'))
    role=d.find(lambda n:n.tag=='article' and n.hasclass('case-copy') and any(q.attrs.get('data-en')=='My role' for q in n.walk()))
    assert p['founder_described_role']==loc(role.find(lambda n:n.tag=='p'))
    assert p['headline']==loc(tech.find(lambda n:n.attrs.get('id')=='technical-heading'))
    assert p['maturity']==maturity[CASES[slug]]
    decision=tech.find(lambda n:n.hasclass('tech-decisions'))
    assert p['engineering_decisions']==[{'title':loc(a.find(lambda n:n.tag=='h4')),'detail':loc(a.find(lambda n:n.tag=='p'))} for a in decision.walk() if a.tag=='article']
    review=tech.find(lambda n:n.hasclass('tech-verification'))
    review_rows=[n for n in review.walk() if n.tag=='article']
    assert p['observed_evidence']==loc(review_rows[0].find(lambda n:n.tag=='p'))
    assert p['verification_boundary']==loc(review_rows[1].find(lambda n:n.tag=='p'))
    value=tech.find(lambda n:n.hasclass('tech-value'))
    assert p['business_applicability']==loc(value.find(lambda n:n.tag=='p'))
    assert p['case_url']==HOME+'projects/'+slug+'.html'
    assert p['experience_url']==p['case_url']+'#experience'
    assert p['technical_url']==p['case_url']+'#technical'
    assert p['sources']==[urljoin(p['case_url'],a.attrs['href']) for a in value.walk() if a.tag=='a']
    for fragment,key in (('quick-contact','contact_url'),('brief-builder','brief_url')):
        route=f'../index.html?project={slug}#{fragment}'
        assert any(n.attrs.get('href')==route for n in d.walk()),(slug,route)
        assert p[key]==HOME+'?project='+slug+'#'+fragment
    assert all(u.startswith('https://') for u in p['sources'])
studio=parse(ROOT.parents[1]/'tools'/'ceo-proposals'/'index.html')
for id in ('draft-file','import-draft','download-draft-template','import-feedback'):
    assert studio.find(lambda n:n.attrs.get('id')==id)
assert studio.find(lambda n:n.attrs.get('http-equiv')=='Content-Security-Policy').attrs['content'].find("connect-src 'none'")>=0
assert any(n.attrs.get('src')=='proposal-draft.js' for n in studio.walk())
assert any(n.attrs.get('href')=='../../site/ceo/portfolio.json' for n in studio.walk())
print('PASS: 8 case-specific quick/detailed contact routes, verified JSON evidence matches 8 pages, local-only proposal draft import and no-server contact controls')
