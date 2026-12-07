import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture, passCheck, reviewAll, ready } from './helpers.mjs';

test('AC-GATE-01: later final rejection supersedes approval', async t => {
  const { engine } = await fixture(t);
  await ready(engine);
  await engine.addReview({ scope: 'final', reviewer: 'reviewer-2', implementer: 'coordinator', verdict: 'changes_required', evidence: 'follow-up review', summary: 'Found an unresolved release issue.' });
  const gate = await engine.gates();
  assert.equal(gate.criteria.find(c => c.id === 'independent-final-review').status, 'FAIL');
  assert.equal(gate.readiness, 'NOT_READY');
});

test('AC-GATE-03: latest applicable failure rejects historical finding evidence', async t => {
  const { engine } = await fixture(t);
  await engine.start();
  await reviewAll(engine);
  const finding = await engine.addFinding({ title: 'Defect', severity: 'medium', paths: ['src/main.js'], evidence: 'reproduction', impact: 'wrong result', remediation: 'fix it' });
  await engine.addCheck(passCheck('baseline'));
  await engine.addCheck({ id: 'defect', argv: [process.execPath, '-e', 'process.exit(process.env.FAR_REGRESSION_FAIL ? 7 : 0)'], category: 'tests', required: false });
  const first = (await engine.runChecks(['defect'])).results[0];
  assert.equal(first.status, 'PASS');
  process.env.FAR_REGRESSION_FAIL = '1';
  t.after(() => delete process.env.FAR_REGRESSION_FAIL);
  const second = (await engine.runChecks(['defect'])).results[0];
  assert.equal(second.status, 'FAIL');
  await assert.rejects(engine.updateFinding({ id: finding.id, status: 'verified', reason: 'Historical pass', implementer: 'coordinator', evidenceIds: [first.id] }), /fresh passing|latest/i);
});

test('completed task satisfies the audit release gate', async t => {
  const { engine } = await fixture(t);
  await engine.start({ mode: 'audit' });
  await reviewAll(engine);
  const [task] = await engine.addTasks([{ title: 'Complete audit task', kind: 'audit', readPaths: ['src/main.js'], instructions: 'Read the assigned source and report the result.' }]);
  const leased = (await engine.wave({ claim: true })).tasks.find(item => item.id === task.id);
  await engine.settle({ id: leased.id, lease: leased.lease, fencing: leased.fencingGeneration, outcome: 'done', summary: 'Completed audit task.' });
  assert.equal((await engine.finish()).readiness, 'NOT_ASSESSED');
});

test('current evidence is selected while superseded corruption remains in reports', async t => {
  const { engine, dir } = await fixture(t);
  await ready(engine);
  const first = (await engine.state()).runs[0];
  await engine.runChecks();
  await fs.writeFile(path.join(dir, first.log), 'superseded evidence tampered');
  const gate = await engine.gates();
  assert.equal(gate.criteria.find(c => c.id === 'mandatory-checks').status, 'PASS');
  await engine.report();
  const report = await fs.readFile(path.join(dir, '.far/reports/VERIFICATION.md'), 'utf8');
  assert.match(report, new RegExp(`${first.id}.*INVALID`));
});

test('same-size evidence changes fail after restoring its mtime', async t => {
  const { engine, dir } = await fixture(t);
  await ready(engine);
  const run = (await engine.state()).runs[0];
  const target = path.join(dir, run.log);
  const stat = await fs.stat(target);
  const original = await fs.readFile(target);
  const changed = Buffer.from(original.map(byte => byte === 120 ? 121 : 120));
  await fs.writeFile(target, changed);
  await fs.utimes(target, stat.atime, stat.mtime);
  assert.equal((await engine.gates()).criteria.find(c => c.id === 'mandatory-checks').status, 'FAIL');

});

test('legacy passing evidence without runtime identity remains usable', async t => {
  const { engine, dir } = await fixture(t);
  await ready(engine);
  const statePath = path.join(dir, '.far/state.json');
  const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
  delete state.runs[0].environment;
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
  assert.equal((await engine.gates()).criteria.find(c => c.id === 'mandatory-checks').status, 'PASS');
});

test('unvalidated failing runs are not reported as verified', async t => {
  const { engine, dir } = await fixture(t);
  await ready(engine);
  await engine.addCheck({ id: 'failing', argv: [process.execPath, '-e', 'process.exit(3)'], required: false }, 'failure-label regression');
  await engine.runChecks(['failing']);
  await engine.report();
  const report = await fs.readFile(path.join(dir, '.far/reports/VERIFICATION.md'), 'utf8');
  assert.match(report, /failing\|FAIL\|not checked/);
});

test('AC-GATE-05: plan cannot finish with an uncovered actionable finding', async t => {
  const { engine } = await fixture(t);
  await engine.start({ mode: 'plan' });
  await reviewAll(engine);
  await engine.addFinding({ title: 'Known blocker', severity: 'medium', paths: ['src/main.js'], evidence: 'reproduction', impact: 'wrong result', remediation: 'fix it' });
  await engine.addCheck(passCheck());
  await engine.sealContract('Plan contract.');
  await assert.rejects(engine.finish(), /plan-action-coverage|action coverage/i);
});

test('reopened findings lose stale disposition coverage', async t => {
  const { engine } = await fixture(t);
  await engine.start({ mode: 'plan' });
  await reviewAll(engine);
  const finding = await engine.addFinding({ title: 'Reopened issue', severity: 'medium', paths: ['src/main.js'], evidence: 'reproduction', impact: 'wrong result', remediation: 'fix it' });
  await engine.updateFinding({ id: finding.id, status: 'deferred', reason: 'temporary' });
  await engine.updateFinding({ id: finding.id, status: 'open', reason: 'new evidence' });
  await engine.addCheck(passCheck());
  await engine.sealContract('Plan contract.');
  assert.equal((await engine.gates()).criteria.find(c => c.id === 'plan-action-coverage').status, 'FAIL');
});

// Keep the clean-plan contract explicit: no task is invented when no finding exists.
test('AC-GATE-06: clean plan may finish with zero remediation tasks', async t => {
  const { engine } = await fixture(t);
  await engine.start({ mode: 'plan' });
  await reviewAll(engine);
  await engine.addCheck(passCheck());
  await engine.sealContract('Clean plan has no actionable findings.');
  const result = await engine.finish();
  assert.equal(result.readiness, 'NOT_ASSESSED');
});
