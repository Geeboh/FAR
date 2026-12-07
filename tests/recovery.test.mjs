import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './helpers.mjs';

const task = { id: 'A', title: 'reconcile task', instructions: 'Return bounded evidence', kind: 'audit', readPaths: ['src/main.js'] };

test('dispatch reconciliation and fenced idempotent settlement reject stale results', async t => {
  const { engine } = await fixture(t);
  await engine.start({ parallel: 1 });
  await engine.addTasks([task]);
  const leased = (await engine.wave({ claim: true })).tasks[0];
  await engine.reconcileTask({ id: 'A', lease: leased.lease, fencing: leased.fencingGeneration, workerId: 'native-1', summary: 'Worker identity persisted.' });
  const input = { id: 'A', lease: leased.lease, fencing: leased.fencingGeneration, outcome: 'done', summary: 'Integrated result', idempotencyKey: 'result-1' };
  const settled = await engine.settle(input);
  assert.equal(settled.status, 'done');
  assert.equal((await engine.settle(input)).status, 'done');
  await engine.reopenTask('A', 'new bounded evidence');
  const next = (await engine.wave({ claim: true })).tasks[0];
  await assert.rejects(engine.settle({ ...input, lease: next.lease, fencing: leased.fencingGeneration, idempotencyKey: 'result-2' }), /stale|fencing|lease/i);
});

test('idempotent settlement replay does not rewrite ledger state', async t => {
  const { engine, dir } = await fixture(t);
  await engine.start({ parallel: 1 });
  await engine.addTasks([task]);
  const leased = (await engine.wave({ claim: true })).tasks[0];
  const input = { id: task.id, lease: leased.lease, fencing: leased.fencingGeneration, outcome: 'done', summary: 'Replay-safe result', idempotencyKey: 'replay-safe' };
  const first = await engine.settle(input);
  const before = await engine.state();
  const beforeBytes = await fs.readFile(path.join(dir, '.far/state.json'));
  const second = await engine.settle(input);
  const after = await engine.state();
  const afterBytes = await fs.readFile(path.join(dir, '.far/state.json'));
  assert.deepEqual(second, first);
  assert.equal(after.revision, before.revision);
  assert.equal(after.updatedAt, before.updatedAt);
  assert.deepEqual(afterBytes, beforeBytes);
});

test('duplicate model telemetry skips writes but new observations persist', async t => {
  const { engine, dir } = await fixture(t);
  await engine.start();
  const record = { observationKey: 'duplicate-telemetry', observedAt: '2026-01-01T00:00:00.000Z', source: 'test' };
  await engine.recordModelUsage([record]);
  const before = await engine.state();
  const beforeBytes = await fs.readFile(path.join(dir, '.far/state.json'));
  assert.deepEqual(await engine.recordModelUsage([record]), { recorded: 0, settledTasks: [] });
  const duplicate = await engine.state();
  assert.equal(duplicate.revision, before.revision);
  assert.deepEqual(await fs.readFile(path.join(dir, '.far/state.json')), beforeBytes);
  assert.deepEqual(await engine.recordModelUsage([{ ...record, observationKey: 'new-telemetry' }]), { recorded: 1, settledTasks: [] });
  assert.equal((await engine.state()).revision, before.revision + 1);
});

test('complete native usage settles its correlated task reservation', async t => {
  const { engine } = await fixture(t);
  await engine.start();
  await engine.addTasks([{ id: 'usage-task', title: 'usage', instructions: 'inspect', kind: 'audit', readPaths: ['src/main.js'] }]);
  const leased = (await engine.wave({ claim: true })).tasks[0];
  await engine.reconcileTask({ id: 'usage-task', lease: leased.lease, fencing: leased.fencingGeneration, workerId: 'native-usage', summary: 'worker bound' });
  const result = await engine.recordModelUsage([{ observationKey: 'usage-observation', agentId: 'native-usage', usage: { calls: 1, inputTokens: 1, outputTokens: 1, costMicro: 0 } }]);
  assert.deepEqual(result.settledTasks, ['usage-task']);
  assert.equal((await engine.state()).budget.settled.calls, 1);
});

test('pause fences dispatch, resume reopens useful work, and cancel records closed outcome', async t => {
  const { engine } = await fixture(t);
  await engine.start();
  await engine.addTasks([task]);
  await engine.control('pause', 'operator pause');
  await assert.rejects(engine.wave({ claim: true }), /paused/i);
  await engine.control('resume', 'operator resume');
  const leased = (await engine.wave({ claim: true })).tasks[0];
  await engine.control('cancel', 'operator cancel');
  const status = await engine.status();
  assert.equal(status.outcome, 'CANCELLED');
  assert.equal(status.lifecycle, 'closed');
  assert.equal((await engine.state()).tasks.find(t => t.id === 'A').cancelRequestedAt !== undefined, true);
  await engine.settle({ id: 'A', lease: leased.lease, fencing: leased.fencingGeneration, outcome: 'cancelled', summary: 'Owned worker reconciled after cancel' });
});

test('no-progress wave limit stops finite and resumable', async t => {
  const { engine } = await fixture(t);
  await engine.start({ policy: { convergence: { maxNoProgressWaves: 1 } } });
  const result = await engine.wave({ claim: true });
  assert.equal(result.tasks.length, 0);
  assert.equal((await engine.status()).outcome, 'NON_CONVERGENT');
});
