'use strict';

const FAILURE_SIGNATURES = [
  { category: 'timeout', patterns: [/\btimed out\b/i, /\bETIMEDOUT\b/] },
  { category: 'invalid_args', patterns: [/Invalid search expression/] },
  { category: 'infra', patterns: [
    /\bEACCES\b/, /\bEPERM\b/, /\bEISDIR\b/, /\bENOTDIR\b/, /\bEMFILE\b/, /\bENFILE\b/, /\bENOSPC\b/,
    /\bELOOP\b/, /\bEBUSY\b/, /\bEROFS\b/, /\bEIO\b/, /\bEPIPE\b/, /\bECONNREFUSED\b/, /\bECONNRESET\b/,
    /\bEHOSTUNREACH\b/, /\bENETUNREACH\b/, /\bEPROTO\b/,
    /no such file or directory/i, /\bNot a file\b/, /\bNot a directory\b/, /is not a (?:file|directory|text file)/i,
    /binary file/i, /not valid UTF-8/i, /\btoo large\b/i, /exceeds .*\bbytes\b/i,
    /Could not start command/i, /changed while (?:preparing approval|approval was pending)/i,
    /disappeared or changed type/i, /changed while awaiting approval/i,
    /Working directory (?:changed|disappeared|was replaced)/i,
  ] },
  { category: 'model', patterns: [
    /\brate limit\b/i, /\bquota\b/i, /\busage limit\b/i, /\btoo many requests\b/i,
    /\bapi key\b/i, /\bunauthorized\b/i, /\bforbidden\b/i, /\boverloaded\b/i,
    /\bmodel (?:not found|unavailable)\b/i,
  ] },
];

function classifyFailure(outcome) {
  if (!outcome || outcome.ok !== false) return null;
  if (outcome.canceled) return 'permission';
  if (outcome.category === 'invalid_args') return 'invalid_args';
  const message = String(outcome.content == null ? '' : outcome.content);
  if (/^Denied:/.test(message.trimStart())) return 'permission';
  for (const group of FAILURE_SIGNATURES) {
    if (group.patterns.some((pattern) => pattern.test(message))) return group.category;
  }
  return 'assertion';
}

function builtinValidate(TOOL_DEFINITIONS, name, args) {
  const definition = TOOL_DEFINITIONS.find((entry) => entry && entry.function && entry.function.name === name);
  if (!definition) return { ok: true, errors: [] };
  const schema = definition.function.parameters || {};
  const value = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const errors = [];
  for (const key of Array.isArray(schema.required) ? schema.required : []) {
    if (value[key] === undefined || value[key] === null) errors.push(`args.${String(key)}: required property missing`);
  }
  const properties = schema.properties || {};
  for (const [key, spec] of Object.entries(properties)) {
    const provided = value[key];
    if (provided === undefined || provided === null || !spec || !spec.type) continue;
    const want = spec.type;
    const got = Array.isArray(provided) ? 'array' : typeof provided;
    const matches = want === 'string' ? got === 'string'
      : want === 'boolean' ? got === 'boolean'
      : want === 'integer' ? got === 'number' && Number.isInteger(provided)
      : want === 'number' ? got === 'number' && Number.isFinite(provided)
      : want === 'object' ? got === 'object'
      : want === 'array' ? got === 'array'
      : true;
    if (!matches) errors.push(`args.${key}: type expected "${want}", got "${got}"`);
  }
  return { ok: errors.length === 0, errors };
}

function validateToolArgs(contractsModule, TOOL_DEFINITIONS, name, args) {
  if (contractsModule) {
    try {
      const verdict = contractsModule.validate(name, args);
      if (verdict && typeof verdict === 'object') {
        const unknownOnly = verdict.ok === false
          && Array.isArray(verdict.errors)
          && verdict.errors.length > 0
          && verdict.errors.every((error) => typeof error === 'string' && /^name: unknown tool /.test(error));
        if (unknownOnly && TOOL_DEFINITIONS.some((entry) => entry && entry.function && entry.function.name === String(name))) {
          return builtinValidate(TOOL_DEFINITIONS, name, args);
        }
        return { ok: verdict.ok === true, errors: Array.isArray(verdict.errors) ? verdict.errors : [] };
      }
      return null;
    } catch (_) {
      return null;
    }
  }
  try { return builtinValidate(TOOL_DEFINITIONS, name, args); } catch (_) { return null; }
}

module.exports = {
  FAILURE_SIGNATURES,
  classifyFailure,
  builtinValidate,
  validateToolArgs,
};
