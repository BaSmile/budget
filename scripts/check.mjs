// npm run check — syntax check + bundle the Worker exactly like a deploy would (no network, no login).
import { execSync } from 'node:child_process';
for (const f of ['public/core.js', 'public/app.js', 'public/sw.js', 'src/worker.js']) execSync(`node --check ${f}`, { stdio: 'inherit' });
execSync('npx wrangler deploy --dry-run --outdir .wrangler/check', { stdio: 'inherit' });
console.log('check ok');
