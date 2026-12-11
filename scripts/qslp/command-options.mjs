const PLANNING_COMMANDS = [
  'plan-all',
  'review-all',
  'research-all',
  'prioritize-all',
  'issues-all',
  'waves-all',
  'implement-all',
  'validate-all',
  'version-all',
  'sync-local',
  'release-all',
  'publish-all',
  'post-release',
];

const WAVE4_COMMANDS = ['metrics', 'cadence', 'reconcile'];
const WAVE789_COMMANDS = [
  'checkpoint',
  'attempt',
  'checkpoint-replay',
  'cadence-triggers',
  'cadence-schedule',
  'cadence-release',
  'adapter-registry',
  'adapter-conformance',
];
const PROFILE_COMMANDS = ['run-all', ...PLANNING_COMMANDS];
const VALID_PROFILES = ['all-skills', 'bundle-audit', 'skill-change', 'incident-hotfix', 'release'];
const TWO_ARGUMENT_COMMANDS = new Set(['attempt', 'checkpoint-replay', 'adapter-conformance']);
const COMMANDS = new Set([
  'run-all',
  'status',
  'resume',
  'inventory',
  'route-all',
  'execute-plan',
  ...PLANNING_COMMANDS,
  ...WAVE4_COMMANDS,
  ...WAVE789_COMMANDS,
]);

function fail(message, code = 2) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

/**
 * Normalize and validate the QSLP CLI surface before any repository work starts.
 * The function intentionally mutates the supplied argv array in the same way
 * the legacy parser did, while returning a fresh options object.
 */
export function parseCommandOptions(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) return { command: 'help' };

  const command = argv.shift();
  if (command === 'run') fail('run is no longer a target command; use run-all');
  if (!COMMANDS.has(command)) fail(`unknown command "${command}"; use --help`);

  const result = {
    command,
    json: false,
    write: false,
    policy: null,
    mode: 'audit_only',
    id: null,
    sources: [],
    capabilities: [],
    tag: null,
    effect: null,
    attemptId: null,
    profile: 'all-skills',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--json') result.json = true;
    else if (token === '--write') result.write = true;
    else if (token === '--policy') {
      result.policy = argv[++i];
      if (!result.policy || result.policy.startsWith('--')) fail('--policy requires a path');
    } else if (token === '--mode') {
      result.mode = argv[++i];
      if (!['audit_only', 'plan_only', 'managed_update', 'full_lifecycle'].includes(result.mode)) {
        fail('--mode must be audit_only, plan_only, managed_update, or full_lifecycle');
      }
    } else if (token === '--source') {
      const source = argv[++i];
      if (!source || source.startsWith('--')) fail('--source requires a URL');
      result.sources.push(source);
    } else if (token === '--capability') {
      const capability = argv[++i];
      if (!capability || capability.startsWith('--')) fail('--capability requires text');
      result.capabilities.push(capability);
    } else if (token === '--tag') {
      result.tag = argv[++i];
      if (!result.tag || result.tag.startsWith('--')) fail('--tag requires a tag');
    } else if (token === '--effect') {
      result.effect = argv[++i];
      if (!result.effect || result.effect.startsWith('--')) fail('--effect requires an effect id');
    } else if (token === '--profile') {
      result.profile = argv[++i];
      if (!result.profile || result.profile.startsWith('--')) fail('--profile requires a profile name');
    } else if (token.startsWith('--')) {
      fail(`unknown option "${token}"; use --help`);
    } else if (result.id && result.attemptId) {
      fail(`${command} accepts exactly two arguments`);
    } else if (result.id && !TWO_ARGUMENT_COMMANDS.has(command)) {
      fail(`${command} accepts exactly one campaignId`);
    } else if (result.id) {
      result.attemptId = token;
    } else {
      result.id = token;
    }
  }

  if ((command === 'status' || command === 'resume') && !result.id) fail(`${command} requires a campaignId`);
  if (PLANNING_COMMANDS.includes(command) && !result.id) fail(`${command} requires a campaignId`);
  if ((command === 'inventory' || command === 'status') && result.write) fail('--write is not supported for this command');
  if (command !== 'run-all' && result.policy) fail('--policy is supported only by run-all');
  if (command !== 'run-all' && result.mode !== 'audit_only') fail('--mode is supported only by run-all');
  if (command !== 'research-all' && result.sources.length) fail('--source is supported only by research-all');
  if (command !== 'post-release' && result.tag) fail('--tag is supported only by post-release');
  if (command !== 'reconcile' && result.effect) fail('--effect is supported only by reconcile');
  if (!PROFILE_COMMANDS.includes(command) && result.profile !== 'all-skills') {
    fail('--profile is supported only by run-all and planning/wave3 commands');
  }
  if (!VALID_PROFILES.includes(result.profile)) {
    fail(`invalid profile "${result.profile}"; valid profiles: ${VALID_PROFILES.join(', ')}`);
  }
  if (['skill-change', 'incident-hotfix'].includes(result.profile)) {
    fail(`profile "${result.profile}" requires an exact scoped inventory, which this runner does not implement; no campaign was created`);
  }
  if (command === 'metrics' && result.write) fail('--write is not supported for metrics');
  if (TWO_ARGUMENT_COMMANDS.has(command) && (!result.id || !result.attemptId)) {
    fail(`${command} requires a campaignId and an attemptId/adapterId/checkpointId`);
  }
  if (['checkpoint', 'cadence-triggers', 'cadence-schedule', 'cadence-release', 'adapter-registry'].includes(command) && !result.id) {
    fail(`${command} requires a campaignId`);
  }
  if (command === 'route-all' && (!result.id || result.capabilities.length === 0)) {
    fail('route-all requires a campaignId and at least one --capability');
  }
  if (command === 'execute-plan' && !result.id) fail('execute-plan requires a campaignId');
  if (command !== 'route-all' && result.capabilities.length) fail('--capability is supported only by route-all');
  return result;
}

export { PLANNING_COMMANDS, VALID_PROFILES };
