const TOOL_LIMIT = 8;
const ANALYSIS_FAMILIES = {
  treeSitter: /tree[_-]?sitter|ast[_-]?grep/i,
  codeGraph: /codegraph/i,
};
const MAINTENANCE = /(^|[_-])(sync|index|rebuild)([_-]|$)/i;
const PONYTAIL_ROLES = ['ponytail', 'ponytail-audit', 'ponytail-review', 'ponytail-debt', 'ponytail-help', 'ponytail-gain'];
const CONTROL = /[\u0000-\u001f\u007f]/;

function strings(values) { return values.filter(value => typeof value === 'string' && value.length > 0); }
function safeSource(tool) { return typeof tool.sourceInfo?.source === 'string' ? tool.sourceInfo.source : typeof tool.source === 'string' ? tool.source : null; }
function candidate(tool, activeNames, activeRegistry) {
  if (!tool || typeof tool !== 'object') return null;
  const name = typeof tool.name === 'string' && tool.name ? tool.name : null;
  if (!name) return null;
  return { name, active: activeRegistry === 'observed' ? activeNames.has(name) : null, source: safeSource(tool), mcpServerName: typeof tool.mcpServerName === 'string' ? tool.mcpServerName : null, mcpToolName: typeof tool.mcpToolName === 'string' ? tool.mcpToolName : null, readOnlyHint: typeof tool.mcpReadOnlyHint === 'boolean' ? tool.mcpReadOnlyHint : null };
}
export function readToolRegistry(pi = {}) {
  let tools = [], registry = 'unknown';
  try {
    const value = pi && typeof pi.getAllTools === 'function' ? pi.getAllTools() : null;
    if (Array.isArray(value)) { tools = value; registry = 'observed'; }
  } catch {}
  let activeTools = [], activeRegistry = 'unknown';
  try {
    const value = pi && typeof pi.getActiveTools === 'function' ? pi.getActiveTools() : null;
    if (Array.isArray(value) && value.every(name => typeof name === 'string')) { activeTools = value; activeRegistry = 'observed'; }
  } catch {}
  return { tools, activeTools, registry, activeRegistry };
}
function toolCandidates(registry, matcher) {
  const activeNames = new Set(registry.activeTools);
  const grouped = new Map();
  for (const tool of registry.tools) {
    const item = candidate(tool, activeNames, registry.activeRegistry);
    if (!item) continue;
    const names = strings([item.name, item.mcpServerName, item.mcpToolName]);
    if (!names.some(name => matcher.test(name))) continue;
    const isMaintenance = names.some(name => MAINTENANCE.test(name));
    const existing = grouped.get(item.name);
    if (!existing || isMaintenance && !existing.maintenance) grouped.set(item.name, { item, maintenance: isMaintenance });
  }
  const selected = [], maintenance = [];
  for (const entry of grouped.values()) (entry.maintenance ? maintenance : selected).push(entry.item);
  return { selected: selected.sort((a, b) => a.name.localeCompare(b.name)), maintenance: maintenance.sort((a, b) => a.name.localeCompare(b.name)) };
}
function visibility(registry) { return registry === 'observed' ? 'not-observed' : 'unknown'; }
export function analysisCapabilities(registry = readToolRegistry()) {
  const tree = toolCandidates(registry, ANALYSIS_FAMILIES.treeSitter);
  const graph = toolCandidates(registry, ANALYSIS_FAMILIES.codeGraph);
  return {
    registry: registry.registry,
    activeRegistry: registry.activeRegistry,
    treeSitter: { status: registry.registry === 'observed' ? tree.selected.length ? 'registered' : 'not-observed' : visibility(registry.registry), tools: tree.selected },
    codeGraph: { status: registry.registry === 'observed' ? graph.selected.length ? 'registered' : 'not-observed' : visibility(registry.registry), tools: graph.selected },
    maintenanceTools: [...tree.maintenance, ...graph.maintenance].sort((a, b) => a.name.localeCompare(b.name)),
    execution: 'not-probed',
  };
}
function boundedNames(group) {
  const names = group.tools.slice(0, TOOL_LIMIT).map(tool => `${tool.name}${tool.active === null ? '' : tool.active ? ' [active]' : ' [inactive]'}`);
  const omitted = Math.max(0, group.tools.length - TOOL_LIMIT);
  return `${group.status}${names.length ? `: ${names.join(', ')}` : ''}${omitted ? ` (+${omitted} omitted)` : ''}`;
}
export function formatAnalysisCapabilities(capabilities) {
  return `Optional structural tools. Tree-sitter/ast-grep ${boundedNames(capabilities.treeSitter)}. CodeGraph ${boundedNames(capabilities.codeGraph)}. Maintenance ${capabilities.maintenanceTools.length ? capabilities.maintenanceTools.slice(0, TOOL_LIMIT).map(tool => tool.name).join(', ') : 'none observed'}. Execution ${capabilities.execution}; inspect schemas and permissions before use. Missing or stale providers fall back to current-source reading and LSP.`;
}
function validSkill(value) { return value && typeof value.name === 'string' && value.name.length > 0 && value.name.length <= 300 && !CONTROL.test(value.name); }
function skillCandidate(value, name) { return { name, uri: `skill://${name}`, source: typeof value.source === 'string' ? value.source : null, manualOnly: value.hide === true }; }
function matchesRole(name, role) {
  if (name === role) return 'bare';
  const match = name.match(/^([^/]+)\/(.+)$/);
  return match && match[2] === role || match && match[2].startsWith(`${role}~`) && /^\d+$/.test(match[2].slice(role.length + 1)) ? 'alias' : null;
}
function roleResult(role, entries, registry) {
  if (registry === 'unknown') return { role, status: 'unknown', selected: null, candidates: [], omittedCandidates: 0 };
  const candidates = entries.sort((a, b) => a.name.localeCompare(b.name)).map(item => skillCandidate(item.value, item.name));
  const bare = entries.find(item => item.name === role);
  const eligibleAliases = entries.filter(item => item.name !== role && item.value.hide !== true);
  let status = 'not-observed', selected = null;
  if (bare) {
    if (bare.value.hide === true) status = 'manual-only';
    else { status = 'available'; selected = bare.name; }
  } else if (eligibleAliases.length === 1) {
    status = 'available'; selected = eligibleAliases[0].name;
  } else if (eligibleAliases.length > 1) status = 'ambiguous';
  else if (entries.length) status = 'manual-only';
  return { role, status, selected, candidates: candidates.slice(0, TOOL_LIMIT), omittedCandidates: Math.max(0, candidates.length - TOOL_LIMIT) };
}
export function ponytailCapabilities(ctx = {}) {
  let raw, registry = 'unknown';
  try {
    raw = ctx && ctx.skills;
    if (Array.isArray(raw)) registry = 'observed';
  } catch {}
  if (registry === 'unknown') return { registry, loaded: 'not-probed', skills: PONYTAIL_ROLES.map(role => roleResult(role, [], registry)) };
  const byRole = new Map(PONYTAIL_ROLES.map(role => [role, []]));
  const names = new Map();
  for (const value of raw) {
    if (!validSkill(value)) continue;
    const roleMatches = PONYTAIL_ROLES.filter(role => matchesRole(value.name, role));
    for (const role of roleMatches) {
      if (!names.has(value.name)) names.set(value.name, { value, name: value.name });
      else if (value.hide === true) names.get(value.name).value = { ...names.get(value.name).value, hide: true };
      if (!byRole.get(role).some(item => item.name === value.name)) byRole.get(role).push(names.get(value.name));
    }
  }
  return { registry, loaded: 'not-probed', skills: PONYTAIL_ROLES.map(role => roleResult(role, byRole.get(role), registry)) };
}
const MODE_ROLES = { audit: ['ponytail-audit'], plan: ['ponytail-audit'], full: ['ponytail', 'ponytail-audit', 'ponytail-review'], remediate: ['ponytail', 'ponytail-review'], verify: ['ponytail-review'] };
export function formatPonytailCapabilities(capabilities, mode = 'full') {
  const wanted = new Set(MODE_ROLES[mode] ?? []);
  const selected = capabilities.skills.filter(skill => wanted.has(skill.role) && skill.status === 'available' && skill.selected).map(skill => `skill://${skill.selected}`);
  return `Optional Ponytail skills. ${selected.length ? `Read before assigned work: ${selected.join(', ')}.` : 'No automatically selected role skill observed.'} Skill bodies are not loaded by discovery. Respect user-disabled modes; audit/debt/help/gain stay bounded assignments.`;
}
