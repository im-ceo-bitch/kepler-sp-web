#!/usr/bin/env python3
"""Refresh public copies and browser-readable fragments from the preserved source.
Run with Python and mistune==3.2.1. Normal site builds use the checked-in fragments.
"""
from pathlib import Path
from urllib.parse import quote, urlsplit
from html import escape
import hashlib, json, re, shutil
import mistune
ROOT=Path(__file__).resolve().parents[1]
SRC=ROOT/'Spider Blockchain Whitepaper'
DEST=ROOT/'site'/'Spider Blockchain Whitepaper'
PREFIX='/Spider%20Blockchain%20Whitepaper/'
DOCS={
 'whitepaper-policy':('docs/tokenomics/MONETARY_PROTOCOL_1.0_RU.md','ru'),
 'whitepaper-read':('docs/whitepaper/WHITEPAPER_v0.2.0_RU.md','ru'),
 'whitepaper-summary':('docs/whitepaper/PUBLIC_SUMMARY_v0.2.0_EN.md','en'),
 'whitepaper-tokenomics':('docs/tokenomics/TOKENOMICS_OVERVIEW_RU.md','ru'),
 'whitepaper-governance':('docs/governance/RESEARCH_DECISIONS_v0.2.0.md','ru'),
 'whitepaper-roadmap':('docs/roadmap/ROADMAP_2026_2032_RU.md','ru'),
}
PUBLIC=[p.relative_to(SRC).as_posix() for p in (SRC/'docs').rglob('*') if p.is_file()]+['MONETARY_PROTOCOL_1.0_README.md','README.md','README_RU.md','CHANGELOG.md','CITATION.cff','RELEASE_NOTES_v0.2.0.md','RIGHTS_AND_BRAND.md','SECURITY.md','SHA256SUMS.txt','CONTRIBUTING.md','PUBLICATION_GUIDE_RU.md']
class Renderer(mistune.HTMLRenderer):
    def __init__(self,source):
        super().__init__(escape=True); self.source=source; self.headings=[]
    def heading(self,text,level,**attrs):
        # Keep a single H1 in the site's shell. The source title remains in the reader.
        slug=f'chapter-{len(self.headings)+1}'; self.headings.append((slug,re.sub('<[^>]+>','',text),level))
        level=min(6,level+1)
        return f'<h{level} id="{slug}">{text}</h{level}>\n'
    def link(self,text,url,title=None):
        parts=urlsplit(url)
        if not parts.scheme and not url.startswith('#'):
            target=(SRC/self.source).parent.joinpath(parts.path).resolve()
            relative=target.relative_to(SRC.resolve()).as_posix()
            if relative not in PUBLIC: raise ValueError(f'Unpublished link: {url}')
            url=PREFIX+quote(relative,safe='/')+('#'+parts.fragment if parts.fragment else '')
        return super().link(text,url,title)
    def table(self,text):return '<div class="reader-table" tabindex="0"><table>'+text+'</table></div>\n'
# The table plugin overrides renderer.table. Wrap the resulting tables afterwards.
for rel in sorted(PUBLIC):
    target=DEST/rel; target.parent.mkdir(parents=True,exist_ok=True); shutil.copyfile(SRC/rel,target)
checks=''.join(f'{hashlib.sha256((DEST/rel).read_bytes()).hexdigest()}  {rel}\n' for rel in sorted(PUBLIC))
(DEST/'SHA256SUMS-WEB.txt').write_text(checks,encoding='utf-8')
fragments={}
for name,(rel,lang) in DOCS.items():
    renderer=Renderer(rel); md=mistune.create_markdown(renderer=renderer,plugins=['table','url'])
    body=md((SRC/rel).read_text(encoding='utf-8'))
    if 'reader-table' not in body: body=body.replace('<table>','<div class="reader-table" tabindex="0"><table>').replace('</table>','</table></div>')
    fragments[name]={'source':rel,'lang':lang,'body':body,'headings':renderer.headings,'sha256':hashlib.sha256((SRC/rel).read_bytes()).hexdigest()}
(ROOT/'scripts/whitepaper_content.json').write_text(json.dumps(fragments,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(f'Published {len(PUBLIC)} original files; generated {len(fragments)} reader fragments')
