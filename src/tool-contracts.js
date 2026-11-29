'use strict';

// SPEC-161 (A4) typed tool contracts, carried into SPEC-153 "Foundry" 1.5.3.
// One source of truth per tool: a JSON-Schema-flavored argument schema in
// TOOLS_SCHEMA plus behavior metadata (sideEffects / idempotent / output
// shape). contracts(name) exposes the typed contract for a tool;
// validate(name, args) runs lightweight type checks BEFORE execution so
// tools.js (A10) can reject malformed calls with a typed invalid_args error
// instead of a runtime throw. Zero dependencies, CommonJS, no I/O, no
// timers: validate() is pure and must never touch the filesystem —
// existence, permissions, and approval stay runtime concerns.

// Argument schemas mirroring TOOL_DEFINITIONS in tools.js (kept in sync by
// hand; every schema uses additionalProperties: false like the definitions).
const TOOLS_SCHEMA = {
  read_file: {
    type: 'object',
    additionalProperties: false,
    required: ['path'],
    properties: {
      path: { type: 'string', minLength: 1 },
      start_line: { type: 'integer', minimum: 1 },
      end_line: { type: 'integer', minimum: 1 },
    },
  },
  write_file: {
    type: 'object',
    additionalProperties: false,
    required: ['path', 'content'],
    properties: {
      path: { type: 'string', minLength: 1 },
      // Empty content is legal (truncating write); runtime caps bytes at
      // 256 KiB, so this maxLength is a safe char-level upper bound.
      content: { type: 'string', maxLength: 262144 },
    },
  },
  edit_file: {
    type: 'object',
    additionalProperties: false,
    required: ['path', 'old_text', 'new_text'],
    properties: {
      path: { type: 'string', minLength: 1 },
      old_text: { type: 'string', minLength: 1 },
      // Empty new_text deletes the matched text.
      new_text: { type: 'string' },
      replace_all: { type: 'boolean' },
    },
  },
  apply_patch: {
    type: 'object',
    additionalProperties: false,
    required: ['patch'],
    properties: {
      // Runtime caps the patch at 128 KiB bytes.
      patch: { type: 'string', minLength: 1, maxLength: 131072 },
    },
  },
  apply_multi: {
    type: 'object',
    additionalProperties: false,
    required: ['edits'],
    properties: {
      // One edit object per file; runtime (multiapply.js) caps the batch at
      // 50 edits and each file at 256 KiB and verifies every precondition
      // against current bytes before anything is staged. Structural checks
      // on the edit objects themselves (path, oldText/newText pairing,
      // unknown keys) are runtime concerns, so the schema stays type-only.
      edits: { type: 'array' },
    },
  },
  list_files: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
    },
  },
  search_files: {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 300 },
      path: { type: 'string', minLength: 1 },
      regex: { type: 'boolean' },
      case_sensitive: { type: 'boolean' },
      context_lines: { type: 'integer', minimum: 0, maximum: 5 },
      max_results: { type: 'integer', minimum: 1, maximum: 200 },
    },
  },
  find_files: {
    type: 'object',
    additionalProperties: false,
    required: ['pattern'],
    properties: {
      pattern: { type: 'string', minLength: 1, maxLength: 300 },
      path: { type: 'string', minLength: 1 },
    },
  },
  web_search: {
    type: 'object',
    additionalProperties: false,
    required: ['query'],
    properties: {
      query: { type: 'string', minLength: 1, maxLength: 300 },
      max_results: { type: 'integer', minimum: 1, maximum: 10 },
    },
  },
  fetch_url: {
    type: 'object',
    additionalProperties: false,
    required: ['url'],
    properties: {
      url: { type: 'string', minLength: 1, maxLength: 2000 },
    },
  },
  run_command: {
    type: 'object',
    additionalProperties: false,
    required: ['command'],
    properties: {
      command: { type: 'string', minLength: 1 },
      cwd: { type: 'string', minLength: 1 },
    },
  },
  // R3 model-owned plan state (task-state.js TASK_STATE_TOOL). The contracts
  // validator is top-level-only, so per-op requirements (title required with
  // 'set', optional with 'update') plus the nested enum/bounds checks stay
  // runtime concerns in task-state.js invoke(); this entry mirrors the
  // declared shape so the gate owns the call instead of the un-mirrored-name
  // fallback.
  task_state: {
    type: 'object',
    additionalProperties: false,
    required: ['op', 'tasks'],
    properties: {
      op: { type: 'string', enum: ['set', 'update'] },
      tasks: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['id', 'status'],
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 100 },
            title: { type: 'string', maxLength: 200 },
            status: { type: 'string', enum: ['pending', 'active', 'done', 'blocked'] },
            evidence: { type: 'string', maxLength: 2000 },
            deps: { type: 'array', items: { type: 'string', maxLength: 100 } },
            kind: { type: 'string', maxLength: 40 },
          },
        },
      },
    },
  },
  check_ports: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      port: { type: 'integer', minimum: 1, maximum: 65535 },
      filter: { type: 'string', maxLength: 100 },
      include_established: { type: 'boolean' },
      host: { type: 'string', maxLength: 120 },
    },
  },
  inspect_deps: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      check_graph: { type: 'boolean' },
    },
  },
  symbol_refs: {
    type: 'object',
    additionalProperties: false,
    required: ['symbol'],
    properties: {
      symbol: { type: 'string', minLength: 1, maxLength: 120 },
      path: { type: 'string', minLength: 1 },
      max_matches: { type: 'integer', minimum: 1, maximum: 400 },
    },
  },
  analyze_complexity: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      top_n: { type: 'integer', minimum: 1, maximum: 100 },
    },
  },
  inspect_env: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
    },
  },
  http_probe: {
    type: 'object',
    additionalProperties: false,
    required: ['url'],
    properties: {
      url: { type: 'string', minLength: 4, maxLength: 2048 },
      method: { type: 'string', enum: ['GET', 'HEAD', 'get', 'head'] },
      timeout_ms: { type: 'integer', minimum: 300, maximum: 20000 },
    },
  },
  git_insights: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      max_commits: { type: 'integer', minimum: 5, maximum: 500 },
      since_days: { type: 'integer', minimum: 1, maximum: 3650 },
    },
  },
  analyze_logs: {
    type: 'object',
    additionalProperties: false,
    required: ['file'],
    properties: {
      file: { type: 'string', minLength: 1 },
      max_clusters: { type: 'integer', minimum: 3, maximum: 50 },
    },
  },
  map_tests: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
    },
  },
  assess_diff_risk: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      base: { type: 'string', minLength: 1, maxLength: 120 },
    },
  },
  inspect_json_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['file'],
    properties: {
      file: { type: 'string', minLength: 1 },
      max_depth: { type: 'integer', minimum: 1, maximum: 8 },
    },
  },
  scan_code_smells: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      max_results: { type: 'integer', minimum: 5, maximum: 150 },
    },
  },
  analyze_call_graph: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      top_n: { type: 'integer', minimum: 5, maximum: 60 },
    },
  },
  security_scan: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      max_findings: { type: 'integer', minimum: 5, maximum: 200 },
    },
  },
  release_check: {
    type: 'object',
    additionalProperties: false,
    required: [],
    properties: {
      path: { type: 'string', minLength: 1 },
      target_version: { type: 'string', minLength: 1, maxLength: 40 },
    },
  },
  decide_architecture: {
    type: 'object',
    additionalProperties: false,
    required: ['topic', 'branches'],
    properties: {
      topic: { type: 'string', minLength: 1, maxLength: 200 },
      branches: {
        type: 'array',
        minItems: 1,
        maxItems: 12,
        items: { type: 'string', minLength: 1 },
      },
    },
  },
};

// Behavior contract per tool. Idempotency is about repeating the same call:
// write_file with identical content converges to the same file state
// (and A10 keys idempotency on it); repeating edit_file/apply_patch fails
// because old_text/hunks no longer match; run_command is arbitrary shell.
// Output shape strings describe the executeTool outcome {ok, content,
// summary} plus the additive fields a tool may attach.
const TOOL_BEHAVIOR = {
  read_file: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "File: <path>\\n<line>: <text>" pages, summary}',
  },
  write_file: {
    sideEffects: true,
    idempotent: true,
    output: '{ok, content: "✓ Created/Updated <path> (N bytes)", summary, diffLines?}',
  },
  edit_file: {
    sideEffects: true,
    idempotent: false,
    output: '{ok, content: "✓ Edited <path>; replaced N match(es)", summary, diffLines?}',
  },
  apply_patch: {
    sideEffects: true,
    idempotent: false,
    output: '{ok, content: "✓ Created/Patched <path> (+a/-r lines)", summary, diffLines?}',
  },
  apply_multi: {
    sideEffects: true,
    idempotent: false,
    output: '{ok, content: "✓ Applied multi-file patch across N file(s) in one transaction (+a/-r lines) + per-file lines + tx id", summary, diffLines?}',
  },
  list_files: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "Directory: <path>\\n[d|f|l] <name>" entries, summary}',
  },
  search_files: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "file:line: match" lines, summary}',
  },
  find_files: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "<path>" lines, summary}',
  },
  web_search: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "Web results for <query>" numbered title/url/snippet list, summary}',
  },
  fetch_url: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "Source: <url> + readable page text", summary}',
  },
  run_command: {
    sideEffects: true,
    idempotent: false,
    output: '{ok, content: "Exit code: N + stdout/stderr", summary, canceled?}',
  },
  // Read-only in the contracts sense: in-memory plan state only, no
  // filesystem/shell effect and no approval (tools.js MUTATING_TOOLS agrees).
  // Repeating the same set/update converges to the same list state.
  task_state: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: "✓ Task list set (N tasks)" / "✓ Updated N tasks" + checklist lines, summary, tasks?}',
  },
  check_ports: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: formatted listening socket table + optional TCP port probes}',
  },
  inspect_deps: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: manifest summary + relative import resolution + circular dependency report}',
  },
  symbol_refs: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: grouped definitions, exports, and caller references with file:line}',
  },
  analyze_complexity: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: LoC, branch count, nesting depth, and hotspot leaderboard}',
  },
  inspect_env: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: masked .env* keys, referenced process.env keys, and toolchain binary check}',
  },
  http_probe: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: read-only GET/HEAD HTTP status, TTFB/total timings, headers, title, preview}',
  },
  git_insights: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: commit velocity, high-churn files, contributor breakdown, recent commits}',
  },
  analyze_logs: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: severity histogram, clustered error signatures, stack locations}',
  },
  map_tests: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: source-to-test mapping, covered modules, untargeted gaps}',
  },
  assess_diff_risk: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: git diff blast radius, 0-100 risk score, risky pattern findings}',
  },
  inspect_json_schema: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: inferred JSON/JSONL/CSV field types, nullability, record counts}',
  },
  scan_code_smells: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: empty catches, long functions, deep nesting, param bloat findings}',
  },
  analyze_call_graph: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: function call graph hubs, fan-in/fan-out, potentially unreferenced helpers}',
  },
  security_scan: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: static security & entropy audit findings with masked previews}',
  },
  release_check: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: pre-release verification checklist & git changelog preview}',
  },
  decide_architecture: {
    sideEffects: false,
    idempotent: true,
    output: '{ok, content: Tree-of-Thought weighted multi-criteria branch comparison matrix}',
  },
};

function typeName(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Derive the {required, optional, types} argument map from a schema:
// required/optional map each argument name to its type; types is the
// combined view over all declared arguments.
function contractArgs(schema) {
  const requiredNames = Array.isArray(schema.required) ? schema.required : [];
  const required = {};
  const optional = {};
  const types = {};
  for (const [key, prop] of Object.entries(schema.properties || {})) {
    const declared = prop && prop.type ? prop.type : 'any';
    types[key] = declared;
    if (requiredNames.includes(key)) required[key] = declared;
    else optional[key] = declared;
  }
  return { required, optional, types };
}

// validate(name, args) -> {ok, errors[]}. Lightweight, synchronous, pure:
// checks argument presence, JSON types, and declared bounds with
// JSON-Schema-flavored error messages naming the violated keyword. Never
// throws; unknown tools produce a single informative error.
function validate(name, args) {
  const errors = [];
  try {
    const key = String(name == null ? '' : name);
    const schema = TOOLS_SCHEMA[key];
    if (!schema) {
      return {
        ok: false,
        errors: [`name: unknown tool "${key}" (expected one of: ${Object.keys(TOOLS_SCHEMA).join(', ')})`],
      };
    }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      return { ok: false, errors: [`args: type expected "object", got "${typeName(args)}"`] };
    }
    const properties = schema.properties || {};
    const requiredNames = Array.isArray(schema.required) ? schema.required : [];
    for (const argKey of Object.keys(args)) {
      if (!(argKey in properties)) {
        errors.push(`args.${argKey}: additionalProperties does not allow "${argKey}"`);
      }
    }
    for (const argKey of requiredNames) {
      if (!Object.prototype.hasOwnProperty.call(args, argKey) || args[argKey] === undefined) {
        errors.push(`args.${argKey}: required property missing`);
      }
    }
    for (const argKey of Object.keys(args)) {
      const prop = properties[argKey];
      if (!prop) continue; // already reported as additionalProperties
      const value = args[argKey];
      if (value === undefined) continue; // required absence reported above
      const want = prop.type;
      const matches = want === 'integer'
        ? typeof value === 'number' && Number.isInteger(value)
        : typeName(value) === want;
      if (!matches) {
        errors.push(`args.${argKey}: type expected "${want}", got "${typeName(value)}"`);
        continue;
      }
      if (typeof value === 'string') {
        if (prop.minLength != null && value.length < prop.minLength) {
          errors.push(`args.${argKey}: minLength ${prop.minLength} violated (got length ${value.length})`);
        }
        if (prop.maxLength != null && value.length > prop.maxLength) {
          errors.push(`args.${argKey}: maxLength ${prop.maxLength} violated (got length ${value.length})`);
        }
      }
      if (typeof value === 'number') {
        if (prop.minimum != null && value < prop.minimum) {
          errors.push(`args.${argKey}: minimum ${prop.minimum} violated (got ${value})`);
        }
        if (prop.maximum != null && value > prop.maximum) {
          errors.push(`args.${argKey}: maximum ${prop.maximum} violated (got ${value})`);
        }
      }
    }
  } catch (error) {
    errors.push(`validate: internal error: ${error && error.message ? error.message : String(error)}`);
  }
  return { ok: errors.length === 0, errors };
}

// contracts(name) -> {args: {required, optional, types}, output,
// sideEffects, idempotent} or null for an unknown tool.
function contracts(name) {
  const key = String(name == null ? '' : name);
  const schema = TOOLS_SCHEMA[key];
  const behavior = TOOL_BEHAVIOR[key];
  if (!schema || !behavior) return null;
  return {
    args: contractArgs(schema),
    output: behavior.output,
    sideEffects: behavior.sideEffects === true,
    idempotent: behavior.idempotent === true,
  };
}

module.exports = { TOOLS_SCHEMA, validate, contracts };
