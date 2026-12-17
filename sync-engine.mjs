// Copies the scanner from ../server/engine into lib/ so the published package has no dependencies.
import fs from 'node:fs';

const from = new URL('../server/engine/', import.meta.url);
const to = new URL('./lib/', import.meta.url);
// outside the Syphr monorepo (this repo on its own) lib/ is already committed: nothing to copy
if (!fs.existsSync(from)) process.exit(0);
fs.mkdirSync(to, { recursive: true });
for (const f of ['rules.mjs', 'scan.mjs', 'tar.mjs']) fs.copyFileSync(new URL(f, from), new URL(f, to));
