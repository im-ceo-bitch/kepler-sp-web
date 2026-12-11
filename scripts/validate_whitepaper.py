#!/usr/bin/env python3
"""Verify public copies and reader source integrity; original manifest discrepancies are documented."""
from pathlib import Path
import hashlib,json
root=Path(__file__).resolve().parents[1]; src=root/'Spider Blockchain Whitepaper'; public=root/'site'/'Spider Blockchain Whitepaper'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
manifest=(public/'SHA256SUMS-WEB.txt').read_text().splitlines()
for line in manifest:
    expected,rel=line.split('  ',1)
    assert sha(public/rel)==sha(src/rel)==expected,rel
readers=json.loads((root/'scripts/whitepaper_content.json').read_text())
for route,d in readers.items():
    assert sha(src/d['source'])==d['sha256'],route
    assert d['body'] in (root/'site'/f'{route}.html').read_text(),route
print(f'PASS: {len(manifest)} public copies identical to original, {len(readers)} reader source hashes and rendered fragments')
