import { cp, mkdir } from 'node:fs/promises';

await mkdir('dist/public', { recursive: true });
for (const entry of ['index.html', 'src', 'assets', 'vendor'])
  await cp(entry, `dist/public/${entry}`, { recursive: true, force: true });
console.log('AUTO_CRATE DIGGER client copied to dist/public');
