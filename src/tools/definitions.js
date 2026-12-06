'use strict';

let taskStateModule = null;
try { taskStateModule = require('../task-state'); } catch (_) { taskStateModule = null; }

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a UTF-8 text file and get its contents back with line numbers. Prefer this for inspecting any file before editing it; very large files are capped, so page through them with start_line and end_line.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, absolute or relative to the current project; e.g. "src/app.js".' },
          start_line: { type: 'integer', minimum: 1, description: 'Optional first line to include (1-based).' },
          end_line: { type: 'integer', minimum: 1, description: 'Optional last line to include (inclusive).' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create a new file or completely replace an existing one (256 KiB max). Prefer edit_file for targeted changes to an existing file; this rewrites the whole file. The user must approve before anything is written.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Destination file path.' },
          content: { type: 'string', description: 'Complete new file contents, replacing any existing file wholesale.' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace exact literal text in an existing UTF-8 file — the preferred way to make a small, targeted change. old_text must match the file verbatim; when it matches more than once the edit fails unless replace_all is true. The user must approve before anything is written.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to edit.' },
          old_text: { type: 'string', description: 'Exact text to find, copied verbatim from the file (whitespace matters); include surrounding lines to make it unique.' },
          new_text: { type: 'string', description: 'Replacement text; use an empty string to delete the matched text.' },
          replace_all: { type: 'boolean', description: 'Replace every match; defaults to false and requires exactly one match.' },
        },
        required: ['path', 'old_text', 'new_text'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_patch',
      description: 'Apply a bounded patch that adds or updates exactly one file — prefer this over repeated edit_file calls when one file needs several changes. Format: a *** Begin Patch line, one *** Add File: path or *** Update File: path header, @@ before each hunk, context lines prefixed with a space, removed lines starting with -, added lines starting with +, then *** End Patch. The user must approve a preview before it is written.',
      parameters: {
        type: 'object',
        properties: { patch: { type: 'string', description: 'Patch for one UTF-8 text file, at most 128 KiB.' } },
        required: ['patch'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'apply_multi',
      description: 'Apply several file edits as ONE atomic transaction — the preferred way to refactor across files, because every file is verified against its expected current text and the whole batch either commits together or leaves every file byte-identical. Each edit targets one UTF-8 text file: give oldText (or oldLines) plus newText (or newLines) for an in-place replacement, newText alone for a whole-file rewrite, create:true to add a file (newText is the whole content), or delete:true to remove one. If ANY precondition fails, NOTHING is applied. At most 50 edits per call. The user must approve a preview listing every file before anything is written.',
      parameters: {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            description: 'One object per file, in one transaction: {path, oldText?, newText?, oldLines?, newLines?, create?, delete?, replaceAll?}.',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: 'File path, absolute or relative to the current project.' },
                oldText: { type: 'string', description: 'Exact text to replace; must match the current file verbatim (copy it from a read_file).' },
                newText: { type: 'string', description: 'Replacement text; with no oldText this replaces the whole file; empty string deletes matched text.' },
                oldLines: { type: 'array', items: { type: 'string' }, description: 'Alternative to oldText: these lines joined with newlines must match verbatim.' },
                newLines: { type: 'array', items: { type: 'string' }, description: 'Alternative to newText: these lines joined with newlines.' },
                create: { type: 'boolean', description: 'Create this file; it must not already exist.' },
                delete: { type: 'boolean', description: 'Delete this file; it must exist (oldText optionally pins its expected content).' },
                replaceAll: { type: 'boolean', description: 'Replace every oldText occurrence; the default requires exactly one match.' },
              },
              required: ['path'],
              additionalProperties: false,
            },
          },
        },
        required: ['edits'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List one directory level: up to 500 sorted entries prefixed d/f/l by type. Symlinks are not followed; use find_files or search_files to look deeper than a single level.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Directory path; defaults to the current project.' } },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Search text files under a directory for a literal phrase (default) or a JavaScript regular expression when regex is true, returning file:line matches. Prefer this to locate code by content; use find_files when you know the file name instead. Skips binary files, common generated folders, and symlinks.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Text to find, or a regular expression when regex is true (max 300 characters); e.g. "TODO|FIXME" with regex:true.' },
          path: { type: 'string', description: 'Directory or file path to search; defaults to the current project.' },
          regex: { type: 'boolean', description: 'Treat query as a JavaScript regular expression; defaults to false.' },
          case_sensitive: { type: 'boolean', description: 'Match letter case; defaults to false.' },
          context_lines: { type: 'integer', minimum: 0, maximum: 5, description: 'Include this many surrounding lines for each match; defaults to 0.' },
          max_results: { type: 'integer', minimum: 1, maximum: 200, description: 'Maximum matching lines to return; defaults to 100.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_files',
      description: 'Find files whose paths match a glob — prefer this over search_files when you know the file name or path shape but not its contents. Returns up to 500 paths; common generated directories are skipped and symlinks are never followed.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Glob for file paths: * matches within one segment, ** across directories, ? one character; e.g. "src/**/*.test.js". Without a / it matches file names at any depth.' },
          path: { type: 'string', description: 'Directory to search; defaults to the current project.' },
        },
        required: ['pattern'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for current or external facts (product/model availability, versions, news, docs, errors). Use it BEFORE answering any question about things outside this repo, and never say you do not know such a thing without searching first. Returns titles, URLs and snippets.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query, 2-12 focused keywords.' },
          max_results: { type: 'integer', minimum: 1, maximum: 10, description: 'Results to return; defaults to 6.' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: 'Fetch a public http(s) page and return its readable text (truncated). Use after web_search to read a promising result. Local and private-network addresses are refused.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full http(s) URL to read.' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Run a shell command and get its stdout, stderr, and exit code. Use it for builds, tests, and other project commands; prefer the dedicated tools for reading, searching, and editing files. Long-running commands are stopped after 2 minutes. Very long output is truncated to keep the beginning and the end. The user must approve the exact command before it starts.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute exactly as approved; e.g. "node --check src/app.js".' },
          cwd: { type: 'string', description: 'Directory to run the command in; defaults to the current project, e.g. "tui".' },
        },
        required: ['command'],
        additionalProperties: false,
      },
    },
  },
  // R3: model-owned task state (Claude Code TodoWrite pattern). The schema
  // mirrors task-state.js TASK_STATE_TOOL; this entry keeps TOOL_DEFINITIONS
  // the single list handed to the model. The definition is spread in only
  // when the guarded task-state module loaded, so an absent module leaves
  // the list byte-identical to the pre-R3 shape.
  ...(taskStateModule ? [taskStateModule.TASK_STATE_TOOL] : []),
  {
    type: 'function',
    function: {
      name: 'check_ports',
      description: 'Inspect listening TCP sockets (via /proc/net/tcp or ss) and optionally probe specific ports to see if they are in use or free.',
      parameters: {
        type: 'object',
        properties: {
          port: { type: 'integer', description: 'Specific port (1-65535) to probe and filter on.' },
          filter: { type: 'string', description: 'Case-insensitive substring filter for process, service, or address.' },
          include_established: { type: 'boolean', description: 'Include ESTABLISHED connections in addition to LISTEN sockets.' },
          host: { type: 'string', description: 'Host to probe when testing a port (default 127.0.0.1).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_deps',
      description: 'Audit workspace dependency manifests (package.json, requirements.txt, Cargo.toml, go.mod) and scan the JS/TS module import graph for missing imports and circular dependencies.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory to inspect (defaults to project root).' },
          check_graph: { type: 'boolean', description: 'Walk local files to detect broken relative imports and circular dependency cycles (default true).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'symbol_refs',
      description: 'Find definitions, exports, and references for a symbol identifier across workspace code files with file:line snippets.',
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string', description: 'Identifier name to look up (e.g. runTurn, ToolRegistry).' },
          path: { type: 'string', description: 'Subdirectory or root path to scan.' },
          max_matches: { type: 'integer', description: 'Maximum matches to return (1-400, default 120).' },
        },
        required: ['symbol'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_complexity',
      description: 'Measure lines of code, comment density, cyclomatic branches, nesting depth, and rank maintainability hotspots.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File or directory to analyze (defaults to workspace root).' },
          top_n: { type: 'integer', description: 'How many top hotspot files to list (default 20).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_env',
      description: 'Run a read-only environment & toolchain audit: checks node/npm/git/python/rg/docker availability, .env* keys (strictly masked), and process.env references in code.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace root to scan (defaults to project root).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'http_probe',
      description: 'Perform a read-only HTTP(S) GET or HEAD probe returning status, TTFB/total timings, headers, redirects, HTML title, and a short body preview.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Target http:// or https:// URL to probe.' },
          method: { type: 'string', enum: ['GET', 'HEAD', 'get', 'head'], description: 'Read-only HTTP method (default GET).' },
          timeout_ms: { type: 'integer', description: 'Request timeout in ms (300-20000, default 6000).' },
        },
        required: ['url'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_insights',
      description: 'Inspect git commit history, file churn hotspots, contributor breakdown, and worktree status.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Repository path (defaults to project root).' },
          max_commits: { type: 'integer', description: 'Recent commits to analyze (5-500, default 80).' },
          since_days: { type: 'integer', description: 'Limit log window to last N days.' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_logs',
      description: 'Parse JSONL, plain text, or stack trace logs to cluster repeated errors, count log levels, and find frequent stack frames.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Path to the log file to inspect.' },
          max_clusters: { type: 'integer', description: 'Maximum unique error signatures to return (3-50, default 15).' },
        },
        required: ['file'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'map_tests',
      description: 'Map workspace source files against test files via direct imports to compute test coverage % and surface untested modules.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Workspace directory to inspect.' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'assess_diff_risk',
      description: 'Analyze current uncommitted/staged git diff (or diff vs base ref) for blast radius, risky code patterns, and a 0-100 risk score.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Repository directory.' },
          base: { type: 'string', description: 'Optional git base ref (defaults to HEAD).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_json_schema',
      description: 'Infer structural schemas (types, nullability, nested properties) from JSON, JSONL, or CSV/TSV files.',
      parameters: {
        type: 'object',
        properties: {
          file: { type: 'string', description: 'Path to a JSON, JSONL, CSV, or TSV file.' },
          max_depth: { type: 'integer', description: 'Maximum nesting depth to inspect (1-8, default 5).' },
        },
        required: ['file'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'scan_code_smells',
      description: 'Scan source files for maintainability smells: empty catch blocks, overly long functions, deep nesting, param bloat, and oversized modules.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory or file to scan (defaults to project root).' },
          max_results: { type: 'integer', description: 'Maximum findings to return (5-150, default 40).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'analyze_call_graph',
      description: 'Extract function call edges, rank architectural hubs by fan-in/fan-out, and spot potentially unreferenced non-exported helpers.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory or file to analyze.' },
          top_n: { type: 'integer', description: 'Maximum hubs to list (5-60, default 15).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'security_scan',
      description: 'Run a static security and secret-entropy vulnerability audit across workspace files with all secret values masked.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory or file to scan.' },
          max_findings: { type: 'integer', description: 'Maximum findings to return (5-200, default 50).' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'release_check',
      description: 'Verify pre-release readiness (package.json, manifest.json, clean git worktree, tests) and synthesize changelog markdown.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Repository directory to inspect.' },
          target_version: { type: 'string', description: 'Expected release semver string.' },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'decide_architecture',
      description: 'Evaluate candidate engineering solutions using Tree-of-Thought weighted multi-criteria scoring and Pareto pruning.',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Architectural decision topic.' },
          branches: { type: 'array', items: { type: 'string' }, description: 'Candidate options to compare.' },
        },
        required: ['topic', 'branches'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'load_skill',
      description: 'Load a specialized domain skill checklist and architectural guidance into active context when working on a matching domain.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Exact skill name from the Available Skills list (e.g. typescript, node-backend, react-nextjs, security).' },
          reason: { type: 'string', description: 'Short explanation of why this skill is needed right now.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'unload_skill',
      description: 'Unload an active skill from context once its subtask is complete to keep prompt context clean and focused.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name of the currently loaded skill to unload.' },
          summary: { type: 'string', description: 'Brief one-line summary of what was completed using the skill.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_constraints',
      description: 'Read the active constraint sheet of this session (`.hhr/sessions/{SESSION_ID}_constraints.txt`): active goals, hard constraints, file paths and key decisions, always kept under 100 lines. Cheapest way to reload what the session must not forget.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_history',
      description: 'Search this session’s append-only transcript (`.hhr/sessions/{SESSION_ID}_history.txt`) and return line-numbered matching blocks. Use it for exact past outputs, diffs or tracebacks — never read the whole history file; page through a block with read_file start_line/end_line.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Literal text to find, or a regular expression when regex is true.' },
          regex: { type: 'boolean', description: 'Treat query as a JavaScript RegExp (case-insensitive); defaults to a literal substring scan.' },
          before: { type: 'integer', minimum: 0, description: 'Context lines before each match (default 2).' },
          after: { type: 'integer', minimum: 0, description: 'Context lines after each match (default 2).' },
          max_matches: { type: 'integer', minimum: 1, description: 'Maximum matching lines to return (default 40, cap 200).' },
        },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
];

module.exports = TOOL_DEFINITIONS;
