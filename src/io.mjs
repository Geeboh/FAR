/** Local persistence and Git snapshots. No third-party dependencies. */
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export const execFileAsync = promisify(execFile);
export const VERSION = require('../package.json').version;
export const STATE_DIR = '.far';
export const now = () => new Date().toISOString();
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
export function requireThat(test, message, code = 'INVALID_INPUT') {
  if (!test) { const e = new Error(message); e.code = code; throw e; }
}
export function text(v, label = 'value', max = 16000) {
  requireThat(typeof v === 'string' && v.trim().length > 0 && v.length <= max, `${label} must be nonempty text (maximum ${max} characters)`);
  return v.trim();
}
export function relative(p, { rootAllowed = false } = {}) {
  requireThat(typeof p === 'string' && !p.includes('\0') && !p.includes('\\'), 'Expected a POSIX-style relative path');
  if (rootAllowed && p === '.') return '.';
  requireThat(p !== '' && !path.posix.isAbsolute(p) && !/^[A-Za-z]:/.test(p) && p.split('/').every(x => x !== '..' && x !== '' && x !== '.'), `Unsafe path: ${p}`);
  return p;
}
export async function noSymlinks(root, rel, allowMissing = true) {
  let p = root;
  for (const part of relative(rel).split('/')) {
    p = path.join(p, part);
    try { requireThat(!(await fs.lstat(p)).isSymbolicLink(), `Refusing symlink in managed path: ${p}`, 'UNSAFE_PATH'); }
    catch (e) { if (e.code === 'ENOENT' && allowMissing) return; throw e; }
  }
}
export async function git(root, args, { optional = false } = {}) {
  try {
    const { stdout } = await execFileAsync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    return stdout;
  } catch (e) { if (optional) return null; throw e; }
}
export async function repositoryRoot(cwd) {
  const real = await fs.realpath(path.resolve(cwd));
  const root = await git(real, ['rev-parse', '--show-toplevel'], { optional: true });
  requireThat(root, 'FAR requires a Git working tree. Initialize Git first, or select the repository root.', 'NO_REPOSITORY');
  return fs.realpath(root.trim());
}
export async function fileHash(file) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
}
function pathInScope(name, scope) {
  if (!scope || scope.unknownDependencies === true) return true;
  const include = scope.include?.length ? scope.include : ['.'];
  const excluded = scope.exclude ?? [];
  const matches = prefix => prefix === '.' || name === prefix || name.startsWith(`${prefix}/`);
  return include.some(matches) && !excluded.some(matches);
}
export async function snapshot(root, maxFiles = 50000, scope) {
  const names = [...new Set((await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0').filter(Boolean))]
    .filter(name => pathInScope(name, scope)).sort();
  requireThat(names.length <= maxFiles, `Repository inventory exceeds ${maxFiles} files; deliberately revise the limit/scope before proceeding`, 'SCOPE_LIMIT');
  const files = [];
  // Git controls enumeration; do not traverse symlinks, ignored caches, or submodules.
  for (const name of names) {
    relative(name);
    if (name === STATE_DIR || name.startsWith(`${STATE_DIR}/`)) continue;
    const full = path.join(root, name);
    try {
      const stat = await fs.lstat(full);
      // Refuse a symlinked ancestor even when the leaf itself is not a symlink.
      const parent = path.posix.dirname(name);
      if (parent !== '.') await noSymlinks(root, parent, false);
      if (stat.isSymbolicLink()) files.push({ path: name, kind: 'symlink', hash: hash(await fs.readlink(full)), bytes: stat.size, executable: false });
      else if (stat.isFile()) files.push({ path: name, kind: 'file', hash: await fileHash(full), bytes: stat.size, executable: !!(stat.mode & 0o111) });
      else if (stat.isDirectory()) files.push({ path: name, kind: 'external-tree', hash: hash(await git(full, ['rev-parse', 'HEAD'], { optional: true }) ?? 'unavailable'), bytes: 0, executable: false });
      else files.push({ path: name, kind: 'special', hash: 'unreadable-special', bytes: stat.size, executable: false });
    } catch (e) {
      if (e.code === 'ENOENT') files.push({ path: name, kind: 'deleted', hash: 'deleted', bytes: 0, executable: false });
      else throw e;
    }
  }
  return { digest: hash(files), files, scannedAt: now(), scope: 'Git tracked + nonignored untracked; .far excluded; symlinks not followed; submodules are integration boundaries' };
}
export async function gitState(root) {
  return {
    head: (await git(root, ['rev-parse', '--verify', 'HEAD'], { optional: true }))?.trim() ?? null,
    branch: (await git(root, ['branch', '--show-current'], { optional: true }))?.trim() ?? null,
    porcelain: await git(root, ['status', '--porcelain=v1', '-z', '--', '.', ':(exclude).far']),
  };
}
export async function ensureStateDir(root) {
  await noSymlinks(root, STATE_DIR);
  await fs.mkdir(path.join(root, STATE_DIR), { recursive: true, mode: 0o700 });
}
export async function migrateState(value, root) {
  requireThat(value?.schemaVersion === 1, 'Only FAR schema version 1 can be migrated', 'MIGRATION_UNSUPPORTED');
  const { normalizePolicy, emptyBudget } = await import('./policy.mjs');
  const { createLearningState } = await import('./learning.mjs');
  const policy = normalizePolicy();
  return {
    ...value,
    schemaVersion: 2,
    root,
    lifecycle: value.status === 'complete' ? 'closed' : value.status === 'blocked' ? 'paused' : value.status,
    outcome: value.status === 'complete' ? 'COMPLETE' : null,
    pauseReason: null,
    options: { ...value.options, profile: policy.profile, policy },
    tasks: value.tasks.map(task => task.status === 'running' && task.fencingGeneration === undefined ? { ...task, fencingGeneration: 0 } : task),
    escalationRequests: [],
    approvalGrants: [],
    budget: emptyBudget(policy),
    dispatch: { intents: [], workers: [] },
    idempotency: {},
    progress: { waves: 0, noProgressWaves: 0, history: [], lastFingerprint: null },
    learning: createLearningState(),
    plan: { revision: 0, entries: [] },
  };
}
const TASK_STATUSES = new Set(['pending', 'running', 'done', 'blocked', 'deferred', 'shelved', 'denied', 'cancelled']);
const FINDING_STATUSES = new Set(['open', 'in_progress', 'fixed', 'verified', 'blocked', 'deferred', 'dismissed']);
const RUN_STATUSES = new Set(['PASS', 'FAIL', 'TIMEOUT', 'CANCELLED', 'CHANGED_DURING_RUN', 'ERROR']);
const RESERVATION_STATES = new Set(['RESERVED', 'RECONCILING', 'SETTLED']);
const RESOURCE_KEYS = ['calls', 'inputTokens', 'outputTokens', 'costMicro'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function validateState(s, root) {
  const requireObject = (value, label) => requireThat(isObject(value), `Invalid ${label}`, 'STATE_INVALID');
  const requireArray = (value, label) => requireThat(Array.isArray(value), `Invalid ${label}`, 'STATE_INVALID');
  const requireText = (value, label) => requireThat(typeof value === 'string' && value.length > 0, `Invalid ${label}`, 'STATE_INVALID');
  const requireInteger = (value, label) => requireThat(Number.isSafeInteger(value) && value >= 0, `Invalid ${label}`, 'STATE_INVALID');
  requireThat(s.root === root && (s.schemaVersion === 1 || s.schemaVersion === 2), 'Unsupported, relocated or damaged FAR state', 'STATE_INVALID');
  for (const [key, values] of [['tasks', s.tasks], ['findings', s.findings], ['runs', s.runs], ['checks', s.checks], ['reviews', s.reviews]]) requireArray(values, key);
  const unique = (values, key, label) => {
    const ids = new Set();
    for (const value of values) { requireText(value[key], `${label} id`); requireThat(!ids.has(value[key]), `Duplicate ${label} id`, 'STATE_INVALID'); ids.add(value[key]); }
    return ids;
  };
  const taskIds = unique(s.tasks, 'id', 'task'), findingIds = unique(s.findings, 'id', 'finding');
  unique(s.checks, 'id', 'check'); unique(s.reviews, 'id', 'review'); unique(s.runs, 'id', 'run');
  for (const task of s.tasks) {
    requireThat(TASK_STATUSES.has(task.status), 'Invalid task status', 'STATE_INVALID');
    requireArray(task.dependsOn, 'task dependencies'); requireArray(task.readPaths, 'task read paths'); requireArray(task.writePaths, 'task write paths'); requireArray(task.history, 'task history');
    for (const dependency of task.dependsOn) requireThat(taskIds.has(dependency), 'Unknown task dependency', 'STATE_INVALID');
    if (task.status === 'running') { requireText(task.lease, 'running task lease'); if (s.schemaVersion === 2) requireInteger(task.fencingGeneration, 'task fencing generation'); }
  }
  for (const finding of s.findings) {
    requireThat(FINDING_STATUSES.has(finding.status), 'Invalid finding status', 'STATE_INVALID');
    requireThat(['critical', 'high', 'medium', 'low'].includes(finding.severity), 'Invalid finding severity', 'STATE_INVALID');
    requireArray(finding.paths, 'finding paths'); requireArray(finding.history, 'finding history');
    if (finding.planCoverage?.taskIds) for (const id of finding.planCoverage.taskIds) requireThat(taskIds.has(id), 'Unknown finding task coverage', 'STATE_INVALID');
    if (finding.planCoverage?.findingId) requireThat(findingIds.has(finding.planCoverage.findingId), 'Unknown finding coverage link', 'STATE_INVALID');
  }
  for (const check of s.checks) { requireArray(check.argv, 'check argv'); requireText(check.specHash, 'check spec hash'); requireText(check.cwd, 'check cwd'); }
  for (const run of s.runs) { requireText(run.checkId, 'run check id'); requireText(run.specHash, 'run spec hash'); requireThat(RUN_STATUSES.has(run.status), 'Invalid run status', 'STATE_INVALID'); }
  for (const review of s.reviews) { requireThat(['batch', 'final'].includes(review.scope), 'Invalid review scope', 'STATE_INVALID'); requireThat(['approve', 'changes_required'].includes(review.verdict), 'Invalid review verdict', 'STATE_INVALID'); }
  if (s.schemaVersion === 2) {
    requireThat(['active', 'paused', 'blocked', 'complete'].includes(s.status), 'Invalid run status', 'STATE_INVALID');
    requireThat(['feature-freeze', 'code-freeze', 'release-candidate'].includes(s.stage), 'Invalid run stage', 'STATE_INVALID');
    requireObject(s.options, 'run options'); requireObject(s.options.policy, 'run policy'); requireObject(s.budget, 'budget');
    for (const section of ['limits', 'settled', 'reserved']) { requireObject(s.budget[section], `budget ${section}`); for (const key of RESOURCE_KEYS) { const value = s.budget[section][key]; requireThat(section === 'limits' ? value === null || Number.isSafeInteger(value) && value >= 0 : Number.isSafeInteger(value) && value >= 0, `Invalid budget ${section}.${key}`, 'STATE_INVALID'); } }
    for (const slots of ['concurrent', 'nativeConcurrent']) if (s.budget[slots]) { requireInteger(s.budget[slots].limit, `budget ${slots} limit`); requireInteger(s.budget[slots].used, `budget ${slots} used`); requireThat(s.budget[slots].used <= s.budget[slots].limit, `Invalid budget ${slots} usage`, 'STATE_INVALID'); }
    requireArray(s.budget.reservations, 'budget reservations');
    const reservationKeys = new Set();
    for (const reservation of s.budget.reservations) { requireText(reservation.key, 'reservation key'); requireThat(!reservationKeys.has(reservation.key), 'Duplicate reservation key', 'STATE_INVALID'); reservationKeys.add(reservation.key); requireThat(RESERVATION_STATES.has(reservation.state), 'Invalid reservation state', 'STATE_INVALID'); requireObject(reservation.usage, 'reservation usage'); for (const key of RESOURCE_KEYS) requireThat(reservation.usage[key] === null || Number.isSafeInteger(reservation.usage[key]) && reservation.usage[key] >= 0, `Invalid reservation usage ${key}`, 'STATE_INVALID'); }
    requireArray(s.escalationRequests, 'escalation requests'); requireArray(s.approvalGrants, 'approval grants'); requireArray(s.modelUsage, 'model usage'); requireArray(s.events, 'events');
    if (s.lifecycle !== undefined) requireThat(['active', 'paused', 'closed'].includes(s.lifecycle), 'Invalid run lifecycle', 'STATE_INVALID');
  }
  return s;
}

export { validateState };

export async function readState(root, required = true) {
  await noSymlinks(root, `${STATE_DIR}/state.json`);
  try {
    let s = JSON.parse(await fs.readFile(path.join(root, STATE_DIR, 'state.json'), 'utf8'));
    requireThat((s.schemaVersion === 1 || s.schemaVersion === 2) && Array.isArray(s.tasks) && Array.isArray(s.findings) && Array.isArray(s.runs) && s.root === root, 'Unsupported, relocated or damaged FAR state; preserve it and inspect before recovery', 'STATE_INVALID');
    if (s.schemaVersion === 1) s = await migrateState(s, root);
    requireThat(['audit', 'plan', 'remediate', 'verify', 'full'].includes(s.mode) && ['active', 'paused', 'blocked', 'complete'].includes(s.status) && ['feature-freeze', 'code-freeze', 'release-candidate'].includes(s.stage) && Number.isInteger(s.revision) && s.options && Number.isInteger(s.options.parallel) && s.options.parallel >= 1 && s.options.parallel <= 32 && ['auto', 'current'].includes(s.options.modelMode) && s.coverage && s.contract && Array.isArray(s.checks) && Array.isArray(s.reviews), 'Invalid FAR ledger fields; preserve state and investigate', 'STATE_INVALID');
    validateState(s, root);
    return s;
  } catch (e) { if (e.code === 'ENOENT' && !required) return null; throw e; }
}
export async function atomicWrite(root, rel, value) {
  await noSymlinks(root, rel);
  const target = path.join(root, relative(rel));
  await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${randomUUID()}.tmp`;
  const file = await fs.open(tmp, 'wx', 0o600);
  try {
    await file.writeFile(typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
    await file.sync();
  } finally { await file.close(); }
  try { await fs.rename(tmp, target); } catch (e) { await fs.rm(tmp, { force: true }); throw e; }
}
export async function withLock(root, callback, waitMs = 5000) {
  await ensureStateDir(root);
  const lock = path.join(root, STATE_DIR, 'write.lock');
  const start = Date.now();
  let handle;
  while (!handle) {
    try { handle = await fs.open(lock, 'wx', 0o600); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      requireThat(Date.now() - start < waitMs, 'FAR state is locked by another writer. Retry after it completes; never delete a live lock.', 'STATE_BUSY');
      await new Promise(r => setTimeout(r, 25));
    }
  }
  await handle.writeFile(JSON.stringify({ pid: process.pid, host: os.hostname(), at: now() }));
  try { return await callback(); }
  finally { await handle.close(); await fs.unlink(lock); }
}
export async function repairDeadLock(root) {
  await noSymlinks(root, `${STATE_DIR}/write.lock`, false);
  const lock = path.join(root, STATE_DIR, 'write.lock');
  const owner = JSON.parse(await fs.readFile(lock, 'utf8'));
  requireThat(owner.host === os.hostname() && Number.isInteger(owner.pid) && owner.pid > 0, 'Cannot establish lock ownership; refusing automatic recovery');
  let alive = true;
  try { process.kill(owner.pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; else throw e; }
  requireThat(!alive, `Lock owner PID ${owner.pid} is still alive`, 'LIVE_LOCK');
  await fs.unlink(lock);
  return { recovered: true, owner };
}
const UNCHANGED = Symbol('far.unchanged');
export function unchanged(value) { return { [UNCHANGED]: value }; }
export async function mutate(root, fn) {
  return withLock(root, async () => {
    const s = await readState(root);
    const result = await fn(s);
    if (result && Object.prototype.hasOwnProperty.call(result, UNCHANGED)) return result[UNCHANGED];
    s.revision += 1; s.updatedAt = now();
    await atomicWrite(root, `${STATE_DIR}/state.json`, s);
    return result;
  });
}
export function event(s, kind, data = {}) { s.events.push({ at: now(), kind, ...data }); }
export function redact(input) {
  return String(input)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(/\b((?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g, '[REDACTED TOKEN]');
}
