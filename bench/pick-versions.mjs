// Which versions the workflow should test: the current script, plus any of the 3 newest
// archived versions that have no results yet (so the home page table is always full).
// Prints a comma-separated list. Also archives the current script in bench/versions.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const code = fs.readFileSync(path.join(ROOT, 'src', '7protox.user.js'), 'utf8');
const current = (code.match(/@version\s+([\d.]+)/) || [])[1];
if (!current) { console.error('No @version in src/7protox.user.js'); process.exit(1); }
fs.writeFileSync(path.join(HERE, 'versions', current + '.user.js'), code);

const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const archived = fs.readdirSync(path.join(HERE, 'versions')).filter((f) => f.endsWith('.user.js')).map((f) => f.replace('.user.js', '')).sort(cmp);
let tested = [];
try {
  const txt = fs.readFileSync(path.join(ROOT, 'src', 'perf.js'), 'utf8');
  tested = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)).rows.map((r) => r.version);
} catch (e) {}
const want = new Set([current, ...archived.slice(-3).filter((v) => !tested.includes(v))]);
console.log([...want].sort(cmp).join(','));
