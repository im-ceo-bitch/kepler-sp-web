// Compare the pre-existing repository with the supplied export, independently of git.
import { readFile, lstat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { commit, files } = JSON.parse(await readFile(join(root, 'docs/spyder-id/baseline.json')));
const issues = [];
for (const [name, expected] of Object.entries(files)) {
  try {
    const p = join(root, name);
    if (!(await lstat(p)).isFile() ||
        createHash('sha256').update(await readFile(p)).digest('hex') !== expected) {
      issues.push('changed ' + name);
    }
  } catch (error) {
    issues.push(error.code + ' ' + name);
  }
}
async function checkAdditions(base) {
  for (const entry of await readdir(join(root, base), { withFileTypes: true })) {
    const name = base + '/' + entry.name;
    if (entry.isDirectory()) await checkAdditions(name);
    else if (!Object.hasOwn(files, name)) issues.push('unexpected ' + name);
  }
}
for (const base of ['site', '.github']) await checkAdditions(base);
if (issues.length) {
  console.error(issues.join('\n'));
  process.exitCode = 1;
} else console.log('MATCH', commit, Object.keys(files).length, 'original files, including Network, CEO and workflows');
