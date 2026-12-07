import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, approve, decideEscalation, emptyBudget, envelope, envelopeWithin, normalizePolicy, proposal, reserve, settleReservation, consumeGrant, updateBudgetLimits } from '../src/policy.mjs';

const baseline = envelope({ provider: 'fixture', model: 'base', effort: 'standard', maxCalls: 2, maxInputTokens: 100, maxOutputTokens: 50, maxWorkers: 1 });
const requested = envelope({ provider: 'fixture', model: 'deep', effort: 'high', maxCalls: 1, maxInputTokens: 20, maxOutputTokens: 10, maxWorkers: 1 });
const request = () => proposal({ runId: 'run-1', taskId: 'task-1', taskRevision: 1, baseline, requested, objective: 'repair fixture', reason: 'two distinct failures', scopeFingerprint: 'scope-1' });

test('new policy defaults to shelve and accepts all four modes', () => {
  assert.equal(DEFAULT_POLICY.escalation.mode, 'shelve');
  for (const mode of ['never', 'shelve', 'ask', 'always']) assert.equal(normalizePolicy({ escalationMode: mode }).escalation.mode, mode);
});

test('policy decisions never dispatch unapproved upgrades', () => {
  const p = request();
  for (const mode of ['never', 'shelve']) {
    const result = decideEscalation({ policy: normalizePolicy({ escalationMode: mode, escalation: { allowedTargets: [{ provider: 'fixture', model: 'deep', effort: 'high' }] } }), proposal: p, host: { enforcement: true } });
    assert.equal(result.state, mode === 'never' ? 'DENIED' : 'SHELVED');
  }
  assert.equal(decideEscalation({ policy: normalizePolicy({ escalationMode: 'ask', escalation: { allowedTargets: [{ provider: 'fixture', model: 'deep', effort: 'high' }] } }), proposal: p, host: { enforcement: true }, trustedApprovalChannel: true }).state, 'PENDING_APPROVAL');
  assert.equal(decideEscalation({ policy: normalizePolicy({ escalationMode: 'always', escalation: { allowedTargets: [{ provider: 'fixture', model: 'deep', effort: 'high' }] } }), proposal: p, host: { enforcement: true } }).state, 'APPROVED');
});

test('host without enforcement shelves escalation instead of claiming control', () => {
  const p = request();
  const result = decideEscalation({ policy: normalizePolicy({ escalationMode: 'always', escalation: { allowedTargets: [{ provider: 'fixture', model: 'deep', effort: 'high' }] } }), proposal: p, host: { enforcement: false } });
  assert.equal(result.state, 'SHELVED');
  assert.match(result.reason, /enforcement/i);
});

test('approval binds exact proposal and is one-use', () => {
  const p = request();
  const grant = approve(p, { source: 'trusted-user', digest: p.digest });
  const used = consumeGrant(grant, p.digest);
  assert.equal(used.used, 1);
  assert.equal(used.state, 'DISPATCH_RESERVED');
  assert.throws(() => consumeGrant(used, p.digest), /expired|revoked|already used/i);
  assert.throws(() => approve(p, { source: 'worker', digest: p.digest }), /trusted user/i);
  assert.throws(() => approve(p, { source: 'trusted-user', digest: 'wrong' }), /digest/i);
});

test('approval rejects denied and terminal proposals', () => {
  const p = request();
  for (const state of ['DENIED', 'SETTLED']) assert.throws(() => approve({ ...p, state }, { source: 'trusted-user', digest: p.digest }), /approval|awaiting|unavailable/i);
});

test('budget reservation conserves resources and rejects oversubscription', () => {
  const policy = normalizePolicy({ budgets: { run: { maxModelCalls: 1, maxInputTokens: 10, maxOutputTokens: 5 }, escalation: { maxConcurrentWorkers: 1 } } });
  const budget = emptyBudget(policy);
  const p = { digest: 'p1', maxCalls: 1, maxInputTokens: 10, maxOutputTokens: 5, maxCostMicro: 0 };
  const first = reserve(budget, p, 'reservation-1');
  assert.equal(first.budget.reserved.calls, 1);
  assert.throws(() => reserve(first.budget, { ...p, digest: 'p2' }, 'reservation-2'), /exhausted|slot/i);
  const settled = settleReservation(first.budget, 'reservation-1', { calls: 1, inputTokens: 8, outputTokens: 3 });
  assert.deepEqual(settled.budget.settled, { calls: 1, inputTokens: 8, outputTokens: 3, costMicro: 0 });
  assert.equal(settled.budget.reserved.calls, 0);
});

test('settlement rejects negative usage without changing balances', () => {
  const policy = normalizePolicy({ budgets: { run: { maxModelCalls: 2 }, escalation: { maxConcurrentWorkers: 1 } } });
  const first = reserve(emptyBudget(policy), { digest: 'negative', maxCalls: 1, maxInputTokens: 1, maxOutputTokens: 1, maxCostMicro: 0 }, 'negative');
  assert.throws(() => settleReservation(first.budget, 'negative', { calls: -1 }), /actual.calls must be an integer/);
  assert.equal(first.budget.settled.calls, 0);
});

test('finite cost caps reject over-limit and unknown reservations', () => {
  const policy = normalizePolicy({ budgets: { run: { maxCostMicro: 1 }, escalation: { maxConcurrentWorkers: 1 } } });
  const budget = emptyBudget(policy);
  assert.throws(() => reserve(budget, { digest: 'over', maxCalls: 1, maxInputTokens: 1, maxOutputTokens: 1, maxCostMicro: 2 }, 'over'), /Budget exhausted for costMicro/);
  assert.throws(() => reserve(budget, { digest: 'unknown', maxCalls: 1, maxInputTokens: 1, maxOutputTokens: 1 }, 'unknown'), /costMicro is required/);
});
test('cost limits use known reconciliation usage and reject unknown cost', () => {
  const uncapped = normalizePolicy({ budgets: { run: { maxCostMicro: null } } });
  const capped = normalizePolicy({ budgets: { run: { maxCostMicro: 2 } } });
  const reserveUnknown = key => reserve(emptyBudget(uncapped), { digest: key, maxCalls: 1, maxInputTokens: 1, maxOutputTokens: 1, maxCostMicro: null }, key).budget;
  const known = settleReservation(reserveUnknown('known'), 'known', { costMicro: 2 }, 'RECONCILING').budget;
  const updated = updateBudgetLimits(known, capped);
  assert.equal(updated.reserved.costMicro, 0);
  assert.equal(updated.settled.costMicro, 0);
  assert.throws(() => reserve(updated, { digest: 'later', maxCalls: 1, maxInputTokens: 1, maxOutputTokens: 1, maxCostMicro: 1 }, 'later'), /Budget exhausted for costMicro/);
  assert.throws(() => updateBudgetLimits(known, normalizePolicy({ budgets: { run: { maxCostMicro: 1 } } })), /settled or reserved costMicro/);
  const settled = settleReservation(updated, 'known', {}, 'SETTLED');
  assert.equal(settled.budget.settled.costMicro, 2);
  assert.equal(settleReservation(settled.budget, 'known', {}, 'SETTLED').replayed, true);
  assert.equal(settleReservation(settled.budget, 'known', {}, 'SETTLED').budget.settled.costMicro, 2);
  assert.throws(() => updateBudgetLimits(settleReservation(reserveUnknown('unknown'), 'unknown', {}, 'RECONCILING').budget, capped), /known reservation estimates/);
});

test('reconciliation retains its hold until final settlement', () => {
  const policy = normalizePolicy({ budgets: { run: { maxModelCalls: 2 }, escalation: { maxConcurrentWorkers: 1 } } });
  const first = reserve(emptyBudget(policy), { digest: 'reconcile', maxCalls: 1, maxInputTokens: 1, maxOutputTokens: 1, maxCostMicro: 0 }, 'reconcile');
  const uncertain = settleReservation(first.budget, 'reconcile', {}, 'RECONCILING');
  assert.equal(uncertain.reservation.state, 'RECONCILING');
  assert.equal(uncertain.budget.reserved.calls, 1);
  assert.equal(uncertain.budget.concurrent.used, 1);
  const settled = settleReservation(uncertain.budget, 'reconcile', { calls: 1, inputTokens: 1, outputTokens: 1, costMicro: 0 }, 'SETTLED');
  assert.equal(settled.reservation.state, 'SETTLED');
  assert.equal(settled.budget.reserved.calls, 0);
  assert.equal(settled.budget.settled.calls, 1);
  assert.equal(settled.budget.concurrent.used, 0);
  assert.equal(settleReservation(settled.budget, 'reconcile', {}, 'SETTLED').replayed, true);
  assert.throws(() => settleReservation(settled.budget, 'reconcile', { calls: 2 }, 'SETTLED'), /different usage|IDEMPOTENCY/);
});

test('envelope cost caps and active concurrency remain bounded', () => {
  const approved = envelope({ provider: 'fixture', model: 'base', effort: 'standard', maxCalls: 2, maxInputTokens: 100, maxOutputTokens: 50, maxWorkers: 2, maxCostMicro: 10 });
  assert.equal(envelopeWithin({ ...approved, maxCostMicro: 11 }, approved), false);
  assert.equal(envelopeWithin({ ...approved, maxCostMicro: null }, approved), false);
  const budget = emptyBudget(normalizePolicy({ budgets: { escalation: { maxConcurrentWorkers: 2 } } }));
  budget.concurrent.used = 2;
  budget.nativeConcurrent.used = 2;
  assert.throws(() => updateBudgetLimits(budget, normalizePolicy({ budgets: { escalation: { maxConcurrentWorkers: 1 }, run: { maxModelCalls: null, maxInputTokens: null, maxOutputTokens: null, maxCostMicro: null }, }, execution: { maxWorkers: 1 } })), /concurrency|active usage/i);
});
