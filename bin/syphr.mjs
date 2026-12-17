#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createAccumulator, scanText, finalize } from '../lib/scan.mjs';
import { RULE_BY_ID, FAMILIES, isScannable } from '../lib/rules.mjs';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const API = process.env.SYPHR_API || 'https://syphr.xyz';
const KEY = process.env.SYPHR_KEY || '';
const MAX_FILES = 20000;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', 'target', 'vendor']);

const HELP = `syphr ${VERSION} — find the cryptography quantum computers break

Usage
  syphr [dir]                     scan a local directory (default .), offline: nothing leaves your machine
  syphr <owner/repo>              scan a public GitHub repository
  syphr --lockfile <file>         rate every dependency: bump it, or fix the calling code
  syphr --package <name>          an npm package from the Syphr index
  syphr --tls <domain>            post-quantum TLS check (X25519MLKEM768)
  syphr --ssh <host>              post-quantum SSH check (mlkem768x25519-sha256)

Options
  --json                          print the result as JSON
  --sarif <file>                  write SARIF 2.1.0 for GitHub code scanning (local scans)
  --min-score <n>                 exit 1 when the score is below n (for CI)
  --all                           print every sample, not the first per rule
  -v, --version                   print the version

Everything but the local scan runs on ${API} and needs a SYPHR holder key in SYPHR_KEY
(create one at ${API}/console#Connect).
Score 0-100: 80+ ready, 50-79 partial, 20-49 heavy, below 20 exposed.`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint(1), dim = paint(2), red = paint(31), yellow = paint(33), green = paint(32), cyan = paint(36);

const band = (s) => (s == null ? 'no findings' : s >= 80 ? 'ready' : s >= 50 ? 'partial' : s >= 20 ? 'heavy' : 'exposed');
const bandColor = (s) => (s == null || s >= 80 ? green : s >= 50 ? cyan : s >= 20 ? yellow : red);

function parseArgs(argv) {
  const o = { target: null, json: false, all: false, sarif: null, minScore: null, lockfile: null, pkg: null, tls: null, ssh: null };
  const val = (i, flag) => { const v = argv[i]; if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value.`); return v; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else if (a === '--json') o.json = true;
    else if (a === '--all') o.all = true;
    else if (a === '--sarif') o.sarif = val(++i, a);
    else if (a === '--lockfile') o.lockfile = val(++i, a);
    else if (a === '--package') o.pkg = val(++i, a);
    else if (a === '--tls') o.tls = val(++i, a);
    else if (a === '--ssh') o.ssh = val(++i, a);
    else if (a === '--min-score') o.minScore = Number(val(++i, a));
    else if (a.startsWith('-')) throw new Error(`Unknown option ${a}. Run syphr --help.`);
    else o.target = a;
  }
  if (o.minScore != null && !(o.minScore >= 0 && o.minScore <= 100)) throw new Error('--min-score takes a number from 0 to 100.');
  return o;
}

function* walk(root, rel = '') {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(root, r); }
    else if (e.isFile()) yield r;
  }
}

function scanDir(root) {
  const acc = createAccumulator();
  let n = 0;
  let truncated = false;
  for (const rel of walk(root)) {
    let size;
    try { size = fs.statSync(path.join(root, rel)).size; } catch { continue; }
    if (!isScannable(rel, size)) continue;
    if (n >= MAX_FILES) { truncated = true; break; }
    n++;
    scanText(acc, rel, fs.readFileSync(path.join(root, rel), 'utf8'));
  }
  return { kind: 'local', target: root, truncated, ...finalize(acc) };
}

/** One tool call on the Syphr MCP endpoint; returns the tool's text. */
async function tool(name, args) {
  if (!KEY) throw new Error(`This runs on ${API} and needs a SYPHR holder key: create one at ${API}/console#Connect, then export SYPHR_KEY=syphr_…`);
  const res = await fetch(`${API}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, 'user-agent': `syphr-cli/${VERSION}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(90_000),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j) throw new Error(j?.error || `${API} answered ${res.status}`);
  if (j.error) throw new Error(j.error.message);
  const text = j.result.content.map((c) => c.text).join('\n');
  if (j.result.isError) throw new Error(text);
  return text;
}

const isRepoRef = (t) => /^(?:https?:\/\/)?(?:www\.)?github\.com\/[\w.-]+\/[\w.-]+/i.test(t) || (/^[\w.-]+\/[\w.-]+(?:@\S+)?$/.test(t) && !fs.existsSync(t));

function printScan(r, all) {
  const s = r.score;
  console.log(`${bold('syphr')} ${r.target} ${dim(`· ${r.files.toLocaleString('en-US')} files read${r.truncated ? ', stopped at the file limit' : ''}`)}`);
  console.log(`${bold(`Score ${s ?? '—'}${s == null ? '' : '/100'}`)} ${bandColor(s)(band(s))}  ${dim(`classical weight ${r.classical}, post-quantum ${r.pq}`)}\n`);
  if (!r.findings.length) { console.log('No quantum-vulnerable cryptography found.'); return; }
  for (const f of r.findings) {
    const rule = RULE_BY_ID[f.rule];
    const sev = f.severity === 'pq' ? green('pq') : f.severity === 'critical' ? red(f.severity) : f.severity === 'high' ? yellow(f.severity) : f.severity;
    console.log(`${sev.padEnd(color ? 17 : 8)} ${bold(rule.title)} ${dim(`${f.rule} · ${FAMILIES[rule.family]} · ${f.count}`)}`);
    for (const x of all ? f.samples : f.samples.slice(0, 1)) console.log(`         ${cyan(`${x.file}:${x.line}`)}  ${dim(x.snippet.slice(0, 100))}`);
  }
  const paths = [...new Set(r.findings.map((f) => RULE_BY_ID[f.rule]).filter((x) => x.family !== 'pq').map((x) => x.path))];
  if (paths.length) {
    console.log(`\n${bold('Migration paths')}`);
    for (const p of paths) console.log(`  · ${p}`);
  }
}

function sarif(r) {
  const used = [...new Set(r.findings.map((f) => f.rule))];
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'syphr', version: VERSION, informationUri: API, rules: used.map((id) => {
        const rule = RULE_BY_ID[id];
        return { id, name: id, shortDescription: { text: rule.title }, fullDescription: { text: rule.path || rule.title }, helpUri: `${API}/chat?q=${encodeURIComponent(`migration_guide ${id}`)}` };
      }) } },
      results: r.findings.flatMap((f) => f.samples.map((x) => ({
        ruleId: f.rule,
        level: f.severity === 'pq' ? 'note' : f.severity === 'critical' ? 'error' : 'warning',
        message: { text: `${RULE_BY_ID[f.rule].title}: ${x.snippet}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: x.file }, region: { startLine: x.line } } }],
      }))),
    }],
  };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) return console.log(HELP);
  if (o.version) return console.log(VERSION);

  // remote checks: the tool's own report, plus the score when it has one
  const remote = o.lockfile ? ['check_dependencies', () => ({ lockfile: fs.readFileSync(o.lockfile, 'utf8'), filename: path.basename(o.lockfile) })]
    : o.pkg ? ['check_package', () => ({ name: o.pkg })]
    : o.tls ? ['check_tls', () => ({ host: o.tls })]
    : o.ssh ? ['check_ssh', () => ({ host: o.ssh })]
    : o.target && isRepoRef(o.target) ? ['scan_repo', () => ({ repo: o.target })]
    : null;
  if (remote) {
    if (o.sarif) throw new Error('--sarif works with local scans: run syphr in the project directory.');
    const text = await tool(remote[0], remote[1]());
    const score = Number(text.match(/(?:readiness|Average readiness of the indexed ones:) (\d+)\/100/)?.[1] ?? NaN);
    if (o.json) console.log(JSON.stringify({ tool: remote[0], score: Number.isNaN(score) ? null : score, text }, null, 2));
    else console.log(text);
    if (o.minScore != null && !Number.isNaN(score) && score < o.minScore) {
      if (!o.json) console.log(`\n${red(`Score ${score} is below --min-score ${o.minScore}.`)}`);
      process.exitCode = 1;
    }
    return;
  }

  const dir = path.resolve(o.target || '.');
  if (o.target && !fs.existsSync(dir) && /^(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(o.target)) {
    throw new Error('That looks like a wallet or token address. syphr reads code: pass a directory, owner/repo or --lockfile.');
  }
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Not a directory: ${dir}`);
  const r = scanDir(dir);
  r.target = path.relative(process.cwd(), dir) || '.';
  if (o.sarif) fs.writeFileSync(o.sarif, JSON.stringify(sarif(r), null, 2));
  if (o.json) console.log(JSON.stringify(r, null, 2));
  else printScan(r, o.all);
  if (o.minScore != null && r.score != null && r.score < o.minScore) {
    if (!o.json) console.log(`\n${red(`Score ${r.score} is below --min-score ${o.minScore}.`)}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(`syphr: ${e.message}`);
  process.exitCode = 2;
});
