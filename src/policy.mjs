import { hash, requireThat, text, now } from './io.mjs';

export const ESCALATION_MODES = ['never', 'shelve', 'ask', 'always'];
export const ESCALATION_STATES = ['PROPOSED', 'DENIED', 'SHELVED', 'PENDING_APPROVAL', 'APPROVED', 'DISPATCH_RESERVED', 'RUNNING', 'RECONCILING', 'SETTLED', 'EXPIRED', 'REVOKED', 'INVALIDATED'];

const integer = (value, label, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max, `${label} must be an integer from ${min} to ${max}`);
  return value;
};

function copy(value) { return structuredClone(value); }
const USAGE_KEYS = ['calls', 'inputTokens', 'outputTokens', 'costMicro'];
function usage(input, label) {
  return Object.fromEntries(USAGE_KEYS.map(key => [key, key === 'costMicro' && input[key] == null ? null : integer(input[key] ?? 0, `${label}.${key}`)]));
}


export const DEFAULT_POLICY = Object.freeze({
  schemaVersion: 2,
  revision: 1,
  source: { kind: 'built-in', eventId: null },
  profile: 'balanced',
  execution: {
    baselineProvider: 'current', baselineModel: 'current', baselineEffort: 'current', maxWorkers: 4,
    isolatedWorkers: true, continueIndependentWork: true, workerTimeoutSeconds: 1800,
    maxCallsPerAttempt: 12, maxInputTokensPerCall: 64000, maxOutputTokensPerCall: 8000,
  },
  escalation: {
    mode: 'shelve', onApprovalUnavailable: 'shelve', maxApprovedUpgradesPerTask: 1,
    maxReconsiderationsPerTask: 2, approvalTtlSeconds: 3600, reconsiderOn: 'relevant-evidence-change',
    autoResumeAfterApproval: false, allowedTargets: [],
  },
  budgets: {
    run: { maxWallTimeSeconds: 14400, maxModelCalls: 120, maxInputTokens: 2000000, maxOutputTokens: 120000, maxCostMicro: null },
    escalation: { maxConcurrentWorkers: 1, maxAdditionalInputTokens: 200000, maxAdditionalOutputTokens: 20000, maxAdditionalCostMicro: null },
    unknownCost: 'block-cost-capped-dispatch', stopBehavior: 'cancel-owned',
  },
  scope: { include: ['.'], exclude: [], since: null, includeWorkingTree: true, dependencyMode: 'conservative', freezeAdmission: true },
  convergence: { maxWaves: 8, maxNoProgressWaves: 3, maxSameFailureAttempts: 2, maxStabilizationPasses: 5, maxDiagnosticPasses: 1, stateHistoryWindow: 8 },
  verification: { localReuse: 'explicit-input-manifest', unknownDependency: 'expand', fullCandidateChecks: true, strictReviewPrecedence: true },
});

export function normalizePolicy(input = {}, base = DEFAULT_POLICY) {
  const candidate = copy(base);
  const source = input.policy ?? input;
  if (source.profile !== undefined) candidate.profile = typeof source.profile === 'string' ? source.profile : { ...candidate.profile, ...source.profile };
  for (const key of ['scope', 'convergence', 'verification']) if (source[key] !== undefined) candidate[key] = { ...candidate[key], ...source[key] };
  if (source.execution) candidate.execution = { ...candidate.execution, ...source.execution };
  if (source.escalation) candidate.escalation = { ...candidate.escalation, ...source.escalation };
  if (source.budgets) candidate.budgets = { ...candidate.budgets, ...source.budgets, run: { ...candidate.budgets.run, ...(source.budgets.run ?? {}) }, escalation: { ...candidate.budgets.escalation, ...(source.budgets.escalation ?? {}) } };
  if (source.escalationMode) candidate.escalation.mode = source.escalationMode;
  requireThat(['quick', 'balanced', 'release'].includes(candidate.profile), 'Invalid policy profile');
  requireThat(ESCALATION_MODES.includes(candidate.escalation.mode), 'Invalid escalation mode');
  requireThat(ESCALATION_MODES.includes(candidate.escalation.onApprovalUnavailable), 'Invalid approval-unavailable policy');
  integer(candidate.execution.maxWorkers, 'maxWorkers', 1, 32);
  integer(candidate.execution.maxCallsPerAttempt, 'maxCallsPerAttempt', 1, 200);
  integer(candidate.execution.maxInputTokensPerCall, 'maxInputTokensPerCall', 1);
  integer(candidate.execution.maxOutputTokensPerCall, 'maxOutputTokensPerCall', 1);
  integer(candidate.escalation.maxApprovedUpgradesPerTask, 'maxApprovedUpgradesPerTask', 0);
  integer(candidate.escalation.maxReconsiderationsPerTask, 'maxReconsiderationsPerTask', 0);
  integer(candidate.escalation.approvalTtlSeconds, 'approvalTtlSeconds', 1);
  for (const [key, value] of Object.entries(candidate.budgets.run)) if (key.startsWith('max')) requireThat(value === null || Number.isSafeInteger(value) && value >= 0, `budgets.run.${key} must be a nonnegative integer or null`);
  integer(candidate.budgets.escalation.maxConcurrentWorkers, 'maxConcurrentWorkers', 1, 32);
  return candidate;
}

export function envelope(input) {
  const out = {
    provider: text(input.provider, 'provider', 300), model: text(input.model, 'model', 300), effort: text(input.effort, 'effort', 100),
    maxCalls: integer(input.maxCalls ?? 1, 'maxCalls', 1), maxInputTokens: integer(input.maxInputTokens ?? 0, 'maxInputTokens'),
    maxOutputTokens: integer(input.maxOutputTokens ?? 0, 'maxOutputTokens'), maxWorkers: integer(input.maxWorkers ?? 1, 'maxWorkers', 1, 32),
    maxCostMicro: input.maxCostMicro == null ? null : integer(input.maxCostMicro, 'maxCostMicro'),
  };
  return Object.freeze(out);
}

export function envelopeWithin(candidate, approved) {
  return candidate.provider === approved.provider && candidate.model === approved.model && candidate.effort === approved.effort &&
    candidate.maxCalls <= approved.maxCalls && candidate.maxInputTokens <= approved.maxInputTokens &&
    candidate.maxOutputTokens <= approved.maxOutputTokens && candidate.maxWorkers <= approved.maxWorkers &&
    (approved.maxCostMicro === null || candidate.maxCostMicro !== null && candidate.maxCostMicro <= approved.maxCostMicro);
}

export function proposal(input) {
  const body = {
    kind: 'far-escalation-proposal', schemaVersion: 2, runId: text(input.runId, 'runId', 200), taskId: text(input.taskId, 'taskId', 200),
    taskRevision: integer(input.taskRevision ?? 0, 'taskRevision'), baseline: envelope(input.baseline), requested: envelope(input.requested),
    objective: text(input.objective, 'objective', 2000), reason: text(input.reason, 'reason', 4000), scopeFingerprint: text(input.scopeFingerprint, 'scopeFingerprint', 200),
    policyRevision: integer(input.policyRevision ?? 1, 'policyRevision'), evidence: [...(input.evidence ?? [])].map(x => text(x, 'evidence', 300)),
    createdAt: input.createdAt ?? now(),
  };
  return { ...body, digest: hash(body), state: 'PROPOSED', decisionHistory: [] };
}
const APPROVABLE_REQUEST_STATES = new Set(['PROPOSED', 'SHELVED', 'PENDING_APPROVAL']);


export function decideEscalation({ policy, proposal: request, host = {}, grant = null, budget = null, trustedApprovalChannel = false }) {
  const p = normalizePolicy(policy);
  const within = envelopeWithin(request.requested, request.baseline);
  if (within) return { decision: 'ALLOW_BASELINE', state: 'APPROVED', reason: 'Requested route remains inside the approved baseline envelope.', requiresHostEnforcement: false };
  if (p.escalation.mode === 'never') return { decision: 'DENY', state: 'DENIED', reason: 'Escalation policy is never.', requiresHostEnforcement: true };
  if (!host.enforcement) return { decision: 'SHELVE', state: 'SHELVED', reason: 'Host cannot prove exact route and envelope enforcement.', requiresHostEnforcement: true };
  if (grant) {
    requireThat(grant.proposalDigest === request.digest, 'Approval grant does not match the immutable proposal', 'APPROVAL_MISMATCH');
    requireThat(grant.state === 'APPROVED' && grant.used < grant.maxUses && (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now()), 'Approval grant is unavailable', 'APPROVAL_UNAVAILABLE');
    return { decision: 'ALLOW_GRANT', state: 'APPROVED', reason: 'Matching trusted approval grant is available.', grantId: grant.id, requiresHostEnforcement: true };
  }
  if (!p.escalation.allowedTargets.some(target => target.provider === request.requested.provider && target.model === request.requested.model && target.effort === request.requested.effort)) {
    return { decision: 'DENY', state: 'DENIED', reason: 'Requested route is not in the explicit escalation allowlist.', requiresHostEnforcement: true };
  }
  if (budget?.available === false) return { decision: 'DENY', state: 'DENIED', reason: 'Applicable resource budget cannot cover the proposal.', requiresHostEnforcement: true };
  if (p.escalation.mode === 'shelve') return { decision: 'SHELVE', state: 'SHELVED', reason: 'Escalation policy shelves upgrades.', requiresHostEnforcement: true };
  if (p.escalation.mode === 'ask') return trustedApprovalChannel
    ? { decision: 'REQUEST_APPROVAL', state: 'PENDING_APPROVAL', reason: 'Trusted approval is required for this upgrade.', requiresHostEnforcement: true }
    : { decision: 'SHELVE', state: 'SHELVED', reason: 'Trusted approval channel is unavailable.', requiresHostEnforcement: true };
  return { decision: 'ALLOW_POLICY', state: 'APPROVED', reason: 'Always policy allows this allowlisted upgrade under the approved envelope.', requiresHostEnforcement: true };
}

export function approve(proposalRecord, { source, digest, maxUses = 1, expiresAt = null, limits = {} } = {}) {
  requireThat(APPROVABLE_REQUEST_STATES.has(proposalRecord.state), 'Escalation proposal is not awaiting approval', 'APPROVAL_UNAVAILABLE');
  requireThat(source === 'trusted-user', 'Only a trusted user control event can approve an escalation', 'UNTRUSTED_APPROVAL');
  requireThat(digest === proposalRecord.digest, 'Approval must bind the exact immutable proposal digest', 'APPROVAL_MISMATCH');
  integer(maxUses, 'maxUses', 1, 1);
  return { id: `G-${hash({ digest, source, maxUses, expiresAt }).slice(0, 24)}`, proposalDigest: digest, source, maxUses, used: 0, expiresAt, limits: copy(limits), state: 'APPROVED', createdAt: now() };
}

export function consumeGrant(grant, digest) {
  requireThat(grant.proposalDigest === digest, 'Grant digest mismatch', 'APPROVAL_MISMATCH');
  requireThat(grant.state === 'APPROVED' && grant.used < grant.maxUses && (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now()), 'Grant is expired, revoked, or already used', 'APPROVAL_UNAVAILABLE');
  return { ...grant, used: grant.used + 1, state: grant.used + 1 >= grant.maxUses ? 'DISPATCH_RESERVED' : 'APPROVED' };
}

export function emptyBudget(policy) {
  const p = normalizePolicy(policy);
  const limits = p.budgets.run;
  return { limits: { calls: limits.maxModelCalls, inputTokens: limits.maxInputTokens, outputTokens: limits.maxOutputTokens, costMicro: limits.maxCostMicro }, settled: { calls: 0, inputTokens: 0, outputTokens: 0, costMicro: 0 }, reserved: { calls: 0, inputTokens: 0, outputTokens: 0, costMicro: 0 }, concurrent: { limit: p.budgets.escalation.maxConcurrentWorkers, used: 0 }, nativeConcurrent: { limit: p.execution.maxWorkers, used: 0 }, reservations: [] };
}

export function updateBudgetLimits(budget, policy) {
  const p = normalizePolicy(policy), next = copy(budget ?? emptyBudget(p));
  const limits = p.budgets.run;
  next.limits = { calls: limits.maxModelCalls, inputTokens: limits.maxInputTokens, outputTokens: limits.maxOutputTokens, costMicro: limits.maxCostMicro };
  for (const key of USAGE_KEYS) {
    const limit = next.limits[key];
    requireThat(limit === null || key === 'costMicro' || resourceTotal(next, key) <= limit, `Configured budget is below settled or reserved ${key}`, 'BUDGET_EXHAUSTED');
  }
  if (next.limits.costMicro !== null) {
    for (const item of next.reservations) {
      requireThat(item.usage.costMicro !== null || item.actual?.costMicro != null, 'Configured cost budget needs known reservation estimates', 'BUDGET_EXHAUSTED');
    }
    requireThat(resourceTotal(next, 'costMicro') <= next.limits.costMicro, 'Configured budget is below settled or reserved costMicro', 'BUDGET_EXHAUSTED');
  }
  next.concurrent.limit = p.budgets.escalation.maxConcurrentWorkers;
  requireThat(next.concurrent.used <= next.concurrent.limit, 'Configured escalation concurrency is below active usage', 'BUDGET_EXHAUSTED');
  next.nativeConcurrent ??= { limit: p.execution.maxWorkers, used: 0 };
  next.nativeConcurrent.limit = p.execution.maxWorkers;
  requireThat(next.nativeConcurrent.used <= next.nativeConcurrent.limit, 'Configured native concurrency is below active usage', 'BUDGET_EXHAUSTED');
  return next;
}


function resourceTotal(budget, key) {
  let total = (budget.settled[key] ?? 0) + (budget.reserved[key] ?? 0);
  if (key === 'costMicro') {
    for (const item of budget.reservations) {
      if (item.state === 'RECONCILING' && item.actual?.costMicro != null) total += item.actual.costMicro - (item.usage.costMicro ?? 0);
    }
  }
  return total;
}
function resourceLimit(budget, key) { return budget.limits[key]; }

export function reserve(budget, request, reservationKey) {
  const existing = budget.reservations.find(r => r.key === reservationKey);
  if (existing) {
    requireThat(existing.requestDigest === request.digest, 'Reservation key was reused for a different request', 'IDEMPOTENCY_MISMATCH');
    return { budget: copy(budget), reservation: existing, replayed: true };
  }
  const usageBound = usage({ calls: request.maxCalls, inputTokens: request.maxInputTokens, outputTokens: request.maxOutputTokens, costMicro: request.maxCostMicro }, 'reservation');
  for (const key of USAGE_KEYS) {
    const limit = resourceLimit(budget, key);
    if (limit === null) continue;
    requireThat(usageBound[key] !== null, `reservation.${key} is required for a finite budget`, 'BUDGET_EXHAUSTED');
    if (key === 'costMicro') {
      requireThat(budget.reservations.every(item => item.state !== 'RECONCILING' || item.actual?.costMicro != null), 'Budget needs known reconciliation cost', 'BUDGET_EXHAUSTED');
    }
    requireThat(resourceTotal(budget, key) + usageBound[key] <= limit, `Budget exhausted for ${key}`, 'BUDGET_EXHAUSTED');
  }
  const concurrencyKey = request.kind === 'native-task' ? 'nativeConcurrent' : 'concurrent';
  const concurrency = budget[concurrencyKey];
  requireThat(concurrency && concurrency.used < concurrency.limit, `${concurrencyKey} worker slot exhausted`, 'SLOT_EXHAUSTED');
  const next = copy(budget);
  for (const key of USAGE_KEYS) next.reserved[key] += usageBound[key] ?? 0;
  next[concurrencyKey].used += 1;
  const reservation = { key: reservationKey, requestDigest: request.digest, usage: usageBound, concurrencyKey, state: 'RESERVED', createdAt: now() };
  next.reservations.push(reservation);
  return { budget: next, reservation, replayed: false };
}

export function settleReservation(budget, reservationKey, actual = {}, state = 'SETTLED') {
  requireThat(['SETTLED', 'RECONCILING'].includes(state), 'Invalid reservation settlement state');
  const current = budget.reservations.find(r => r.key === reservationKey);
  requireThat(current, 'Unknown resource reservation', 'RESERVATION_UNKNOWN');
  if (current.state === 'SETTLED') {
    if (Object.keys(actual).length) {
      const replayUsage = usage({ ...current.actual, ...actual }, 'actual');
      requireThat(hash(replayUsage) === hash(current.actual), 'Reservation settlement was replayed with different usage', 'IDEMPOTENCY_MISMATCH');
    }
    return { budget: copy(budget), reservation: current, replayed: true };
  }
  const usageActual = usage({ ...current.usage, ...(current.actual ?? {}), ...actual }, 'actual');
  const next = copy(budget);
  if (state === 'RECONCILING') {
    if (current.state === 'RECONCILING' && Object.keys(actual).length) {
      requireThat(hash(usageActual) === hash(current.actual), 'Reconciliation was replayed with different usage', 'IDEMPOTENCY_MISMATCH');
    }
    const reservation = { ...current, actual: usageActual, state, reconciledAt: now() };
    next.reservations = next.reservations.map(item => item.key === reservationKey ? reservation : item);
    return { budget: next, reservation, replayed: false };
  }
  for (const key of USAGE_KEYS) {
    next.reserved[key] -= current.usage[key] ?? 0;
    next.settled[key] += usageActual[key] ?? 0;
  }
  const concurrency = next[current.concurrencyKey ?? 'concurrent'];
  requireThat(concurrency, 'Reservation concurrency state is missing', 'STATE_INVALID');
  concurrency.used -= 1;
  requireThat(concurrency.used >= 0, 'Reservation concurrency underflow', 'STATE_INVALID');
  const reservation = { ...current, actual: usageActual, state, settledAt: now() };
  next.reservations = next.reservations.map(item => item.key === reservationKey ? reservation : item);
  return { budget: next, reservation, replayed: false };
}
