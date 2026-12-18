#!/usr/bin/env python3
"""Validate all self-contained CEO HTML routes, assets, links, localization and policy integrity."""
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit, unquote
import subprocess, json
root=Path(__file__).resolve().parents[1]/'site/ceo'
class Parser(HTMLParser):
    def __init__(self): super().__init__(); self.ids=set(); self.urls=[]; self.headings=0; self.rewards=[]; self.topics=[]; self.dimensions=[]; self.intel=[]; self.cells=0; self.skills=0; self.services=0; self.industries=[]; self.steps=[]; self.trust=0
    def handle_starttag(self,tag,raw):
        a=dict(raw)
        if tag=='h1': self.headings+=1
        if 'service-card' in a.get('class','').split(): self.services+=1
        if 'data-industry-panel' in a: self.industries.append(a['data-industry-panel'])
        if 'data-step' in a: self.steps.append(a['data-step'])
        if 'trust-index' in a.get('class','').split(): self.trust+=1
        if 'data-topic' in a: self.topics.append(a['data-topic'])
        if 'data-intel' in a: self.intel.append(a['data-intel'])
        if 'data-dimension' in a: self.dimensions.append(a['data-dimension'])
        if 'intel-cell' in a.get('class','').split(): self.cells+=1
        if 'intel-skill' in a.get('class','').split(): self.skills+=1
        if 'id' in a: assert a['id'] not in self.ids, a['id']; self.ids.add(a['id'])
        if any('data-'+x in a for x in ('en','ru','uz')): assert all(a.get('data-'+x) for x in ('en','ru','uz')), a
        if tag=='img': assert 'alt' in a
        if 'data-year' in a and 'data-amount' in a: self.rewards.append((int(a['data-year']),a['data-amount']))
        for k in ('href','src','poster'):
            if k in a:self.urls.append(a[k])
pages={}
for f in sorted(root.rglob('*.html')):
    p=Parser();p.feed(f.read_text());assert p.headings==1,f;pages[f.resolve()]=p
assert set(('products','work','expertise','comparisons','about','contact'))<=pages[(root/'index.html').resolve()].ids
expected_cases={'iumrah','kelvin','spyder','spector','showroom','iumrah-business','kepler-engine','spyder-messenger'}
assert len(pages)==10
assert {f.stem for f in pages if f.parent.name=='projects'}==expected_cases
for slug in expected_cases:
    case=pages[(root/'projects'/f'{slug}.html').resolve()]
    assert 'evidence' in case.ids,(slug,'missing evidence section')
    assert any(f'project={slug}' in u for u in case.urls),(slug,'missing case-aware contact')
assert all(f'./projects/{slug}.html' in pages[(root/'index.html').resolve()].urls for slug in expected_cases)
assert 'https://autosaleumar.com/' in pages[(root/'projects/showroom.html').resolve()].urls

main=pages[(root/'index.html').resolve()]
assert main.services==8 and main.industries==['auto','travel','retail','services','startup'] and main.steps==['0','1','2','3'] and main.trust==7
assert main.topics==main.intel==['identity','vault','travel','messenger','chain','os','auto']
assert main.dimensions==['workflow','workflow','engineering','maturity']*7 and main.cells==84 and main.skills==6
assert sum(1 for u in main.urls if u.startswith('?project=') and 'compare=' in u)==7
links=0
for f,p in pages.items():
    for u in p.urls:
        a=urlsplit(u)
        if a.scheme: assert a.scheme=='https' or u=='tel:+998508898845',u;continue
        target=(f.parent/unquote(a.path)).resolve() if a.path else f
        assert target.is_relative_to(root.resolve()) and target.is_file(),(f,u)
        if a.fragment: assert target in pages and a.fragment in pages[target].ids,(f,u)
        links+=1
for f in (root/'assets').glob('*.js'): subprocess.run(['node','--check',str(f)],check=True)
policy=json.loads((root/'assets/showcase/monetary-policy.json').read_text()); years=policy['annual_reward_budget_atomic']; assert policy['activation_allowed'] is False
assert sum(map(int,years))==int(policy['validator_reserve_atomic']);assert int(policy['genesis_supply_atomic'])+int(policy['validator_reserve_atomic'])==int(policy['max_supply_atomic']);assert pages[(root/'projects/spyder.html').resolve()].rewards==list(enumerate(years,1))
print(f'PASS: {len(pages)} pages, {links} local links/assets, translations, JS syntax, 15 exact M-01 reward values, 7 comparisons / 28 criteria / 84 cells / 6 competencies / 8 services / 5 industries / 4 steps / 7 trust principles')

# Keep evidence and interaction checks in the existing deployment validation path.
subprocess.run(['python3',str(Path(__file__).with_name('validate_ceo_experience.py'))],check=True)
subprocess.run(['node',str(Path(__file__).with_name('test_ceo_gallery.cjs'))],check=True)
subprocess.run(['python3',str(Path(__file__).with_name('validate_ceo_technical.py'))],check=True)
subprocess.run(['python3',str(Path(__file__).with_name('validate_ceo_commercial.py'))],check=True)
subprocess.run(['node','--test',str(Path(__file__).with_name('test_ceo_commercial.cjs'))],check=True)
subprocess.run(['node',str(Path(__file__).with_name('test_ceo_portfolio.cjs'))],check=True)
