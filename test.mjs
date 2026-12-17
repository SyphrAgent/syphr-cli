// node test.mjs — the CLI end to end on a throwaway project (local scan offline; remote calls need SYPHR_KEY).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const bin = new URL('./bin/syphr.mjs', import.meta.url).pathname;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'syphr-cli-'));
fs.mkdirSync(path.join(dir, 'src'));
fs.writeFileSync(path.join(dir, 'src', 'sign.js'), "const crypto = require('crypto');\nconst s = crypto.createSign('RSA-SHA256');\njwt.sign(payload, key, { algorithm: 'ES256' });\n");
const run = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, SYPHR_KEY: '', NO_COLOR: '1' } });

const j = JSON.parse(execFileSync(process.execPath, [bin, '.', '--json'], { cwd: dir, encoding: 'utf8' }));
assert.equal(j.kind, 'local');
assert.ok(j.score < 80 && j.findings.some((f) => f.rule === 'sig-node'), JSON.stringify(j.findings.map((f) => f.rule)));
assert.equal(run('.', '--min-score', '90').status, 1, 'below min-score fails the build');
assert.equal(run('.', '--sarif', 'out.sarif').status, 0);
const s = JSON.parse(fs.readFileSync(path.join(dir, 'out.sarif'), 'utf8'));
assert.equal(s.version, '2.1.0');
assert.ok(s.runs[0].results.some((r) => r.locations[0].physicalLocation.artifactLocation.uri === 'src/sign.js'));
const remote = run('panva/jose');
assert.equal(remote.status, 2);
assert.match(remote.stderr, /SYPHR_KEY/);
assert.match(run('--bogus').stderr, /Unknown option/);
console.log('cli ok: local scan, min-score, SARIF, key required for remote');
