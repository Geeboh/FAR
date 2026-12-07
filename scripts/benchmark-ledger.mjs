#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const scriptPath = fileURLToPath(import.meta.url);
const packageRoot = path.resolve(path.dirname(scriptPath), '..');
const ALLOWED_RECORDS = new Set([100, 1000, 10000]);
const ALLOWED_CONCURRENCY = new Set([1, 2, 4]);
const MAX_CHILD_MS = 15000;

function fail(message) { throw new Error(message); }
function integer(value, name, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!/^\d+$/.test(String(value))) fail(`${name} must be an integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) fail(`${name} must be ${min}..${max}`);
  return parsed;
}
function parseArgs(argv) {
  const out = { records: 100, concurrency: 1, samples: 5, sourceRoot: packageRoot, worker: false };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) fail(`unknown argument ${key}`);
    const name = key.slice(2);
    if (name === 'worker') { out.worker = true; continue; }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) fail(`missing value for --${name}`);
    if (name === 'records') out.records = integer(value, 'records');
    else if (name === 'concurrency') out.concurrency = integer(value, 'concurrency');
    else if (name === 'samples') out.samples = integer(value, 'samples', 5, 30);
    else if (name === 'source-root') out.sourceRoot = path.resolve(value);
    else if (name === 'fixture-root') out.fixtureRoot = path.resolve(value);
    else if (name === 'worker-index') out.workerIndex = integer(value, 'worker-index', 0);
    else fail(`unknown argument --${name}`);
  }
  if (!out.worker) {
    if (!ALLOWED_RECORDS.has(out.records)) fail('records must be 100, 1000, or 10000');
    if (!ALLOWED_CONCURRENCY.has(out.concurrency)) fail('concurrency must be 1, 2, or 4');
    if (out.samples < 5 || out.samples > 30) fail('samples must be 5..30');
  } else if (!out.fixtureRoot) fail('worker requires --fixture-root');
  return out;
}
function now() { return new Date().toISOString(); }
function median(values) { return percentile(values, 0.5); }
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}
function stats(values) {
  const valid = values.filter(value => Number.isFinite(value));
  return { samples: values, validSamples: valid.length, failures: values.length - valid.length, median: valid.length ? median(valid) : null, p95: valid.length ? percentile(valid, 0.95) : null, min: valid.length ? Math.min(...valid) : null, max: valid.length ? Math.max(...valid) : null };
}
async function runGit(cwd, args) { await exec('git', ['-C', cwd, ...args], { maxBuffer: 1024 * 1024 }); }
async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'far-ledger-bench-'));
  await runGit(root, ['init', '-q']);
  await runGit(root, ['config', 'user.name', 'FAR Benchmark']);
  await runGit(root, ['config', 'user.email', 'far-benchmark@example.invalid']);
  for (const [name, body] of Object.entries({
    'src/main.js': 'export const main = 1;\n',
    'src/worker.js': 'export const worker = 2;\n',
    'src/util.js': 'export const util = 3;\n',
    'README.md': '# Benchmark fixture\n',
  })) {
    const target = path.join(root, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, body);
  }
  await runGit(root, ['add', '.']);
  await runGit(root, ['commit', '-qm', 'benchmark fixture']);
  return root;
}
async function importSource(sourceRoot) {
  const suffix = `?benchmark=${randomUUID()}`;
  const [engine, io] = await Promise.all([
    import(`${pathToFileURL(path.join(sourceRoot, 'src/engine.mjs')).href}${suffix}`),
    import(`${pathToFileURL(path.join(sourceRoot, 'src/io.mjs')).href}${suffix}`),
  ]);
  return { FarEngine: engine.FarEngine, readState: io.readState, mutate: io.mutate, atomicWrite: io.atomicWrite, hash: io.hash, now: io.now };
}
async function setupFixture(sourceRoot, records, modules) {
  const root = await createFixture();
  const engine = await modules.FarEngine.open(root);
  await engine.start({ parallel: 4 });
  await engine.recordCoverage({ paths: ['README.md', 'src/main.js', 'src/util.js', 'src/worker.js'], reviewer: 'benchmark-auditor', evidence: 'synthetic fixture review', summary: 'Synthetic benchmark fixture only.' });
  const checkIds = ['check-a', 'check-b', 'check-c', 'check-linked'];
  for (const [index, id] of checkIds.entries()) {
    await engine.addCheck({ id, required: id !== 'check-linked', argv: [process.execPath, '-e', `process.stdout.write(${JSON.stringify(`benchmark-check-${index}`)})`], category: 'tests' });
  }
  await engine.sealContract('Synthetic benchmark contract.');
  const runResults = (await engine.runChecks()).results;
  if (runResults.length !== 4 || runResults.some(run => run.status !== 'PASS')) fail('fixture check setup failed');
  const linked = runResults.find(run => run.checkId === 'check-linked');
  const finding = await engine.addFinding({ title: 'Linked synthetic finding', severity: 'medium', paths: ['src/main.js'], evidence: 'synthetic evidence', impact: 'benchmark only', remediation: 'benchmark only' });
  await engine.updateFinding({ id: finding.id, status: 'verified', implementer: 'benchmark-coordinator', reason: 'Synthetic evidence is current.', evidenceIds: [linked.id] });
  const [doneTask] = await engine.addTasks([{ title: 'Completed synthetic task', kind: 'audit', readPaths: ['src/main.js'], instructions: 'Synthetic benchmark task.' }]);
  await modules.mutate(root, state => {
    const task = state.tasks.find(item => item.id === doneTask.id);
    task.status = 'done'; task.summary = 'Synthetic task completed.'; task.history.push({ at: now(), outcome: 'done', summary: task.summary, infrastructure: false, tier: 'economy' });
    return state;
  });
  const replayTask = (await engine.addTasks([{ title: 'Replay synthetic task', kind: 'audit', readPaths: ['src/util.js'], instructions: 'Synthetic replay task.' }]))[0];
  const leased = (await engine.wave({ claim: true })).tasks.find(item => item.id === replayTask.id);
  const replayInput = { id: leased.id, lease: leased.lease, fencing: leased.fencingGeneration, outcome: 'done', summary: 'Synthetic replay task.', idempotencyKey: 'benchmark-settle-replay' };
  await engine.settle(replayInput);
  await engine.recordModelUsage([{ observationKey: 'benchmark-model-observation', observedAt: now(), source: 'benchmark' }]);
  const stateBeforeHistory = await engine.state();
  const content = index => Buffer.from(`benchmark-log-${String(index).padStart(8, '0')}`.padEnd(4096, 'x'));
  for (const [index, run] of stateBeforeHistory.runs.entries()) {
    const body = content(index);
    await fs.writeFile(path.join(root, run.log), body);
  }
  await modules.mutate(root, state => {
    for (const [index, run] of state.runs.entries()) run.logHash = modules.hash(content(index));
    const historicalCount = records - state.runs.length;
    const historical = [];
    for (let i = 0; i < historicalCount; i += 1) {
      const template = state.runs[i % state.runs.length];
      const id = `E-${randomUUID()}`;
      const body = content(i + state.runs.length);
      const log = `.far/evidence/${id}.log`;
      historical.push({ ...structuredClone(template), id, log, logHash: modules.hash(body), startedAt: now(), finishedAt: now(), integrity: undefined, integrityReason: undefined });
    }
    state.runs = [...historical, ...state.runs];
    const findingCount = Math.max(1, Math.floor(records / 10));
    for (let i = 0; i < findingCount; i += 1) {
      state.findings.push({ id: `F-BENCH-${i}`, title: `Historical synthetic finding ${i}`, severity: 'low', classification: 'test-gap', category: 'benchmark', paths: ['src/main.js'], evidence: 'synthetic', impact: 'benchmark', remediation: 'benchmark', releaseBlocking: false, status: 'dismissed', planCoverage: { kind: 'disposition', reason: 'synthetic', at: now() }, dedup: { algorithm: 'benchmark', key: `bench-${i}`, aliases: [] }, at: now(), history: [] });
    }
    for (let i = 0; i < records; i += 1) state.events.push({ at: now(), kind: 'benchmark-history', index: i });
    return state;
  });
  const generatedState = await modules.readState(root);
  await modules.mutate(root, state => {
    for (const [index, run] of state.runs.entries()) run.logHash = modules.hash(content(index));
    return state;
  });
  const finalState = await modules.readState(root);
  await Promise.all(finalState.runs.map((run, index) => fs.writeFile(path.join(root, run.log), content(index))));
  return { root, engine, replayInput, linkedFindingId: finding.id, linkedEvidenceId: linked.id, state: finalState, records, logsBytes: finalState.runs.reduce((sum, run) => sum + 4096, 0) };
}
async function timed(label, fn) {
  const start = process.hrtime.bigint();
  const value = await fn();
  const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
  return { label, durationMs, value };
}
async function timedSafe(label, fn) {
  try { return await timed(label, fn); }
  catch (error) { return { label, durationMs: null, value: null, error: error.message }; }
}
async function measureSample(sourceRoot, records, concurrency, modules) {
  const setupStart = process.hrtime.bigint();
  const fixture = await setupFixture(sourceRoot, records, modules);
  const setupMs = Number(process.hrtime.bigint() - setupStart) / 1e6;
  try {
    const statePath = path.join(fixture.root, '.far/state.json');
    const raw = await fs.readFile(statePath, 'utf8');
    const parse = await timed('json.parse', async () => JSON.parse(raw));
    const stringify = await timed('json.stringify', async () => JSON.stringify(parse));
    const clone = await timed('structuredClone', async () => structuredClone(parse));
    const operationResults = {};
    let replayBefore, replayAfter, replayBeforeBytes, replayAfterBytes, telemetryBefore, telemetryAfter, telemetryBeforeBytes, telemetryAfterBytes;
    for (const [label, fn] of [
      ['readState', () => modules.readState(fixture.root)],
      ['gates', () => fixture.engine.gates(false)],
      ['addFinding', () => fixture.engine.addFinding({ title: `Measured unique finding ${randomUUID()}`, paths: ['src/worker.js'], evidence: 'measured', impact: 'measured', remediation: 'measured' })],
      ['settleReplay', () => fixture.engine.settle(fixture.replayInput)],
      ['recordModelUsageDuplicate', () => fixture.engine.recordModelUsage([{ observationKey: 'benchmark-model-observation', observedAt: now(), source: 'benchmark' }])],
      ['verifiedFinding', () => fixture.engine.updateFinding({ id: fixture.linkedFindingId, status: 'verified', implementer: 'benchmark-coordinator', reason: 'Measured current evidence.', evidenceIds: [fixture.linkedEvidenceId] })],
      ['report', () => fixture.engine.report()],
    ]) {
      if (label === 'settleReplay') { replayBefore = await modules.readState(fixture.root); replayBeforeBytes = await fs.readFile(statePath); }
      if (label === 'recordModelUsageDuplicate') { telemetryBefore = await modules.readState(fixture.root); telemetryBeforeBytes = await fs.readFile(statePath); }
      const measured = await timedSafe(label, fn);
      operationResults[label] = measured;
      if (label === 'settleReplay') { replayAfter = await modules.readState(fixture.root); replayAfterBytes = await fs.readFile(statePath); }
      if (label === 'recordModelUsageDuplicate') { telemetryAfter = await modules.readState(fixture.root); telemetryAfterBytes = await fs.readFile(statePath); }
    }
    if (concurrency > 1) {
      const beforeConcurrent = await modules.readState(fixture.root);
      operationResults.concurrentUnique = await runConcurrent(sourceRoot, fixture.root, concurrency);
      const afterConcurrent = await modules.readState(fixture.root);
      const concurrentFindings = afterConcurrent.findings.filter(finding => finding.title.startsWith('Concurrent finding ')).length - beforeConcurrent.findings.filter(finding => finding.title.startsWith('Concurrent finding ')).length;
      if (concurrentFindings !== concurrency) operationResults.concurrentUnique.error = `expected ${concurrency} concurrent findings, observed ${concurrentFindings}`;
    }
    const after = await modules.readState(fixture.root);
    const report = await fs.readFile(path.join(fixture.root, '.far/reports/VERIFICATION.md'), 'utf8');
    const errors = [];
    for (const [label, operation] of Object.entries(operationResults)) if (operation.error) errors.push(`${label}: ${operation.error}`);
    if (operationResults.settleReplay?.value?.status !== 'done') errors.push('settlement replay returned wrong task');
    if (replayBefore?.revision !== replayAfter?.revision || replayBefore?.updatedAt !== replayAfter?.updatedAt || !replayBeforeBytes?.equals(replayAfterBytes)) errors.push('settlement replay changed durable state');
    if (operationResults.recordModelUsageDuplicate?.value?.recorded !== 0) errors.push('duplicate telemetry recorded new observation');
    if (telemetryBefore?.revision !== telemetryAfter?.revision || telemetryBefore?.updatedAt !== telemetryAfter?.updatedAt || !telemetryBeforeBytes?.equals(telemetryAfterBytes)) errors.push('duplicate telemetry changed durable state');
    const gate = operationResults.gates?.value;
    if (!gate || !Array.isArray(gate.criteria) || !['READY', 'NOT_READY', 'CONDITIONALLY_READY'].includes(gate.readiness) || gate.criteria.find(item => item.id === 'mandatory-checks')?.status !== 'PASS') errors.push('gate result was incomplete or mandatory checks did not pass');
    const budget = after.budget;
    for (const key of ['calls', 'inputTokens', 'outputTokens', 'costMicro']) if (budget.limits[key] !== null && budget.settled[key] + budget.reserved[key] > budget.limits[key]) errors.push(`budget exceeded for ${key}`);
    for (const key of ['concurrent', 'nativeConcurrent']) if (budget[key] && budget[key].used > budget[key].limit) errors.push(`concurrency exceeded for ${key}`);
    if (after.findings.length < fixture.state.findings.length + 1) errors.push('unique finding was lost');
    if (!report.includes('VERIFICATION.md') && !report.includes('Executed verification')) errors.push('report missing');
    for (const run of after.runs) if (run.status === 'PASS' && !report.includes(`|${run.id}|${run.checkId}|PASS|verified|`)) errors.push(`report did not verify ${run.id}`);
    let logBytes = 0;
    for (const run of after.runs) {
      try { logBytes += (await fs.stat(path.join(fixture.root, run.log))).size; }
      catch (error) { errors.push(`log stat failed for ${run.id}: ${error.message}`); }
    }
    const operations = Object.fromEntries(Object.entries(operationResults).map(([key, value]) => [key, value.durationMs ?? null]));
    return {
      setupMs,
      operations,
      concurrentStartupMs: operationResults.concurrentUnique?.startupMs ?? null,
      diagnostics: { parseMs: parse.durationMs, stringifyMs: stringify.durationMs, cloneMs: clone.durationMs },
      records, concurrency, ledgerBytes: Buffer.byteLength(await fs.readFile(statePath)), logCount: after.runs.length,
      logBytes, expectedHashBytes: after.runs.length * 4096, findings: after.findings.length, tasksDone: after.tasks.filter(task => task.status === 'done').length,
      revision: after.revision, errors,
    };
  } catch (error) {
    return { setupMs, operations: {}, diagnostics: { parseMs: null, stringifyMs: null, cloneMs: null }, records, concurrency, ledgerBytes: null, logCount: null, logBytes: null, expectedHashBytes: null, findings: null, tasksDone: null, revision: null, errors: [`sample: ${error.message}`] };
  } finally { await fs.rm(fixture.root, { recursive: true, force: true }); }
}
function runConcurrent(sourceRoot, fixtureRoot, concurrency) {
  return new Promise(resolve => {
    const children = [], results = [], launchedAt = Date.now(); let ready = 0, finished = 0, settled = false, timer, readyAt = null, startedAt = null;
    const stop = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const child of children) child.kill('SIGTERM');
      resolve({ durationMs: startedAt === null ? null : Date.now() - startedAt, startupMs: readyAt === null ? null : readyAt - launchedAt, workers: results, error: error?.message ?? null });
    };
    timer = setTimeout(() => stop(new Error('benchmark worker timeout')), MAX_CHILD_MS);
    for (let i = 0; i < concurrency; i += 1) {
      const child = spawn(process.execPath, [scriptPath, '--worker', '--source-root', sourceRoot, '--fixture-root', fixtureRoot, '--worker-index', String(i)], { stdio: ['pipe', 'pipe', 'pipe'] });
      children.push(child);
      let buffer = '';
      child.stdout.on('data', data => {
        buffer += data;
        for (;;) {
          const index = buffer.indexOf('\n'); if (index < 0) break;
          const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
          if (line === 'READY') { ready += 1; if (ready === concurrency) { readyAt = Date.now(); startedAt = readyAt; for (const item of children) item.stdin.write('GO\n'); } }
          else if (line) {
            try { results.push(JSON.parse(line)); }
            catch (error) { stop(error); return; }
            finished += 1;
            if (finished === concurrency) stop();
          }
        }
      });
      child.once('error', stop);
      child.once('close', (code, signal) => { if (!settled && code !== 0 && finished < concurrency) stop(new Error(`benchmark worker exited ${code ?? signal}`)); });
      child.stderr.on('data', data => process.stderr.write(`[benchmark worker ${i}] ${data}`));
    }
  });
}
async function worker(args) {
  const { FarEngine } = await importSource(args.sourceRoot);
  const engine = await FarEngine.open(args.fixtureRoot);
  process.stdout.write('READY\n');
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    if (line.trim() !== 'GO') continue;
    const start = process.hrtime.bigint();
    await engine.addFinding({ title: `Concurrent finding ${args.workerIndex}`, paths: ['src/util.js'], evidence: 'concurrent', impact: 'concurrent', remediation: 'concurrent' });
    process.stdout.write(`${JSON.stringify({ durationMs: Number(process.hrtime.bigint() - start) / 1e6 })}\n`);
    input.close();
    process.exit(0);
  }
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.worker) return worker(args);
  const warmup = await measureSample(args.sourceRoot, args.records, args.concurrency, await importSource(args.sourceRoot));
  const samples = [];
  for (let i = 0; i < args.samples; i += 1) {
    process.stderr.write(`sample ${i + 1}/${args.samples} records=${args.records} concurrency=${args.concurrency}\n`);
    samples.push(await measureSample(args.sourceRoot, args.records, args.concurrency, await importSource(args.sourceRoot)));
  }
  const operationNames = [...new Set(samples.flatMap(sample => Object.keys(sample.operations)))];
  const operations = Object.fromEntries(operationNames.map(name => [name, stats(samples.map(sample => sample.operations[name]))]));
  const diagnostics = Object.fromEntries(['parseMs', 'stringifyMs', 'cloneMs'].map(name => [name, stats(samples.map(sample => sample.diagnostics[name]))]));
  const errors = [...(warmup.errors ?? []), ...samples.flatMap(sample => sample.errors)];
  const result = { schema: 1, sourceRoot: path.resolve(args.sourceRoot), runtime: { node: process.version, platform: process.platform, arch: process.arch, cpuCount: os.availableParallelism?.() ?? os.cpus().length, load: os.loadavg?.() ?? null }, parameters: { records: args.records, concurrency: args.concurrency, samples: args.samples }, warmup: { setupMs: warmup.setupMs, errors: warmup.errors ?? [] }, operations, diagnostics, samples, errors, correctness: errors.length === 0 && warmup.logCount === args.records && warmup.expectedHashBytes === warmup.logBytes && samples.every(sample => sample.logCount === args.records && sample.expectedHashBytes === sample.logBytes), straceAvailable: await exec('sh', ['-c', 'command -v strace || true']).then(result => !!result.stdout.trim()), attribution: 'Component timings identify JSON and hash work; physical I/O attribution is unknown unless separately traced.' };
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.correctness) process.exitCode = 1;
}
main().catch(error => { console.error(`benchmark-ledger: ${error.stack ?? error.message}`); process.exitCode = 1; });
