#!/usr/bin/env python3
"""Validate the architecture case structure, translations and maturity boundaries."""
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'site' / 'ceo'
CASES = {
    'iumrah': 'Source reviewed',
    'iumrah-business': 'Source reviewed',
    'kepler-engine': 'Source reviewed',
    'kelvin': 'Published design',
    'spyder': 'Published design',
    'spyder-messenger': 'Prototype / design target',
    'showroom': 'Source reviewed',
    'spector': 'Prototype / design target',
}
VOID = {'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}

class Node:
    def __init__(self, tag, attrs=None):
        self.tag = tag
        self.attrs = dict(attrs or [])
        self.children = []
    def walk(self):
        for c in self.children:
            if isinstance(c, Node):
                yield c
                yield from c.walk()
    def text(self):
        return ''.join(c.text() if isinstance(c, Node) else c for c in self.children).strip()
    def hasclass(self, cls):
        return cls in self.attrs.get('class', '').split()
    def find(self, fn):
        matches = [n for n in self.walk() if fn(n)]
        assert len(matches) == 1, (self.tag, len(matches))
        return matches[0]

class Parser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.root = Node('root')
        self.stack = [self.root]
    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs)
        self.stack[-1].children.append(n)
        if tag not in VOID:
            self.stack.append(n)
    def handle_startendtag(self, tag, attrs):
        n = Node(tag, attrs)
        self.stack[-1].children.append(n)
    def handle_endtag(self, tag):
        for i in range(len(self.stack)-1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return
    def handle_data(self, text):
        self.stack[-1].children.append(text)

def parse(path):
    p = Parser()
    p.feed(path.read_text(encoding='utf-8'))
    return p.root

def translations(node):
    count = 0
    for n in node.walk():
        if any('data-'+lang in n.attrs for lang in ('en','ru','uz')):
            assert all(n.attrs.get('data-'+lang, '').strip() for lang in ('en','ru','uz'))
            assert n.text() == n.attrs['data-en'], (n.tag, n.text())
            assert not any(isinstance(c, Node) for c in n.children), 'Localization would erase nested content'
            count += 1
    return count

def main():
    localizations = 0
    for slug,status in CASES.items():
        body = parse(ROOT/'projects'/f'{slug}.html')
        tech = body.find(lambda n:n.attrs.get('id')=='technical')
        assert tech.tag == 'section' and tech.attrs['aria-labelledby']=='technical-heading'
        assert tech.find(lambda n:n.attrs.get('id')=='technical-heading').tag=='h2'
        assert tech.find(lambda n:n.hasclass('tech-status')).text()==status
        flow=tech.find(lambda n:n.hasclass('tech-flow'))
        assert flow.tag=='ol' and sum(n.tag=='li' for n in flow.walk())==3
        decisions=tech.find(lambda n:n.hasclass('tech-decisions'))
        assert sum(n.tag=='article' for n in decisions.walk())==3
        assert all(n.text() for n in decisions.walk() if n.tag in ('h4','p'))
        review=tech.find(lambda n:n.hasclass('tech-verification'))
        assert sum(n.tag=='article' for n in review.walk())==2
        assert review.find(lambda n:n.hasclass('tech-limit')).text()
        value=tech.find(lambda n:n.hasclass('tech-value'))
        assert value.find(lambda n:n.hasclass('tech-links')).text()
        assert any(n.attrs.get('href')=='#technical' for n in body.find(lambda n:n.hasclass('case-hero')).walk())
        count = translations(tech)
        assert count >= 25, (slug, count)
        localizations += count

    home=parse(ROOT/'index.html')
    exp=home.find(lambda n:n.attrs.get('id')=='expertise')
    index=exp.find(lambda n:n.attrs.get('id')=='technical-cases')
    links=[n for n in index.walk() if n.hasclass('tech-index-link')]
    assert len(links)==len(CASES)
    for slug, status in CASES.items():
        a=index.find(lambda n:n.attrs.get('href')==f'./projects/{slug}.html#technical')
        assert a.text().endswith('Architecture ↗')
        assert status in a.text()
    localizations+=translations(index)
    print(f'PASS: {len(CASES)} localized technical cases; 24 data-flow stages, 24 engineering decisions, 8 evidence boundaries and 8 home links; {localizations} translated leaves')

if __name__ == "__main__":
    main()
