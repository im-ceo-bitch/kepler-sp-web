"""Verify source and generated public views without floating-point monetary arithmetic."""
from monetary_policy import POLICY, ROOT, REL, SHA, fmt, ALLOCATIONS
from pathlib import Path
from html.parser import HTMLParser
from hashlib import sha256
class Scan(HTMLParser):
    def __init__(self): super().__init__();self.bars=[];self.links=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='button' and a.get('class')=='bar':self.bars.append((a['data-year'],a['data-amount']))
        if tag=='a':self.links.append(a.get('href',''))
site=ROOT/'site'; source=ROOT/'Spider Blockchain Whitepaper'/REL; public=site/'Spider Blockchain Whitepaper'/REL
assert source.read_bytes()==public.read_bytes() and sha256(public.read_bytes()).hexdigest()==SHA
expected=[(str(i),fmt(n)) for i,n in enumerate(POLICY['annual_reward_budget_atomic'],1)]
for route in ('index','coin'):
    text=(site/(route+'.html')).read_text();p=Scan();p.feed(text)
    assert p.bars==expected,route
    for item in ALLOCATIONS: assert fmt(item['amount_atomic'])+' SPD' in text, (route,item['role'])
    for i,amount in expected: assert f'<tr><td>{i}</td><td>{amount}</td></tr>' in text
for route in ('index','coin','whitepaper','chain','developers','governance','whitepaper-policy'):
    p=Scan();p.feed((site/(route+'.html')).read_text())
    assert any(x.endswith(REL) for x in p.links),route
    if route!='whitepaper-policy':assert '/whitepaper-policy.html' in p.links,route
assert 'activation_allowed' in (site/'chain.html').read_text()
print('PASS: exact source SHA-256, 15 annual budgets and 7 allocation amounts on both views; 7 policy/JSON routes; activation gate')
