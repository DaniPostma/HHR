'use strict';

/*
 * tui/src/context.js — A7 dynamic context allocation (SPEC-161 A7, carried by
 * SPEC-153). Implements the owner's brief §3D: allocate a character budget
 * across instructions, code, tool results, and conversation history; compress
 * older material first; preserve exact error messages verbatim.
 *
 * Everything is measured in characters: the gateway and TUI already reason in
 * chars, so a char budget keeps this module model-agnostic and dependency-free.
 *
 * Zero deps. CommonJS. Pure: no timers, no I/O, no environment reads, no
 * global mutation.
 *
 * Allocation priority (highest first):
 *   1. instructions         — kept verbatim; head-truncated only when the
 *                             budget itself is smaller than the instructions.
 *   2. verbatim error lines — scanned out of tool results and error-flagged
 *                             history entries; never paraphrased; error lines
 *                             are never cut mid-line (whole lines only).
 *   3. recent code          — newest entries first; once the budget runs
 *                             tight, older entries are dropped entirely
 *                             (oldest compressed first).
 *   4. tool results         — newest first; the OLDEST SUCCESSFUL output is
 *                             compressed first and hardest (error-flagged
 *                             results keep a larger share; their verbatim
 *                             lines already live in section 2).
 *   5. history              — newest first; oldest entries compressed, then
 *                             dropped.
 */

const DEFAULT_BUDGET_CHARS = 60000;

// A line is treated as an error line when it matches any of:
//   - a lowercase/uppercase keyword like error, fatal, panic, traceback,
//     failed, permission denied, command not found, no such file ...
//   - a *XError word (TypeError, SyntaxError, AssertionError, ...)
//   - a Node/errno code token (ENOENT, EACCES, ECONNREFUSED, ERR_*, ...)
//   - a JS stack frame ("    at fn (/file.js:1:2)")
const ERROR_LINE_RE = new RegExp(
  '(^|[^a-zA-Z])(error|fatal|panic|exception|traceback|segmentation fault|core dumped|failed|failure|permission denied|command not found|no such file|refusing|denied)' +
  '|\\b[a-zA-Z]+Error\\b' +
  '|\\b(ENOENT|EACCES|EPERM|EISDIR|ENOTDIR|EMFILE|ENOSPC|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPROTO|EADDRINUSE|ERR_[A-Z]+)\\b' +
  '|^\\s+at\\s+',
  'i'
);

// Error lines get at most this share of the budget inside compressToolResult
// so head+tail always keep room; within allocate() the errors section simply
// takes what it needs before code/tool/history are considered.
const ERROR_BLOCK_SHARE = 0.4;
// Below this cap there is no room for head+marker+errors+tail; fall back to
// plain head-truncation. At 160+ the error-preserving layout always fits.
const COMPRESS_MIN_CAP = 160;

function toText(v) {
  if (typeof v === 'string') return v;
  if (v == null) return '';
  if (typeof v === 'object') {
    if (typeof v.text === 'string') return v.text;
    if (typeof v.content === 'string') return v.content;
    try {
      const s = JSON.stringify(v);
      if (typeof s === 'string') return s;
    } catch (e) { /* cyclic or otherwise unserializable: fall through */ }
  }
  return String(v);
}

function normalizeList(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v;
  return [v];
}

// A tool result is "error-flagged" when its shape says so, independent of any
// line-content heuristics.
function isErrorResult(v) {
  if (!v || typeof v !== 'object') return false;
  if (v.ok === false) return true;
  if (v.isError === true) return true;
  if (v.error === true) return true;
  if (typeof v.error === 'string' && v.error.length > 0) return true;
  if (Number.isFinite(v.exitCode) && v.exitCode !== 0) return true;
  return false;
}

// Avoid splitting UTF-16 surrogate pairs on head/tail truncation cuts.
function sliceHeadSafe(text, maxLen) {
  if (maxLen <= 0) return '';
  if (maxLen >= text.length) return text;
  let end = maxLen;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

function sliceTailSafe(text, tailLen) {
  if (tailLen <= 0) return '';
  if (tailLen >= text.length) return text;
  let start = text.length - tailLen;
  const first = text.charCodeAt(start);
  if (first >= 0xdc00 && first <= 0xdfff && start + 1 < text.length) start += 1;
  return text.slice(start);
}

// Head-truncate `text` to at most maxChars characters, ending with an honest
// omission marker. The returned string is never longer than maxChars.
function headTruncate(text, maxChars) {
  if (!(maxChars > 0)) return '';
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  let suffix = '\n...[HHR: ' + String(omitted).padStart(7, ' ') + ' chars truncated]';
  let keep = maxChars - suffix.length;
  if (keep < 1) {
    suffix = '\n...[HHR: truncated]';
    keep = Math.max(0, maxChars - suffix.length);
  }
  const out = sliceHeadSafe(text, keep) + suffix;
  return out.length > maxChars ? sliceHeadSafe(out, maxChars) : out;
}

// Extract lines that look like error lines, in order, verbatim.
function extractErrorLines(text) {
  const src = typeof text === 'string' ? text : toText(text);
  if (!src) return [];
  const out = [];
  for (const line of src.split(/\r?\n/)) {
    if (line.length > 0 && ERROR_LINE_RE.test(line)) out.push(line);
  }
  return out;
}

// compressToolResult(text, maxChars) -> string
//
// - text.length <= maxChars  -> text returned UNCHANGED (byte-exact).
// - otherwise                -> head + omission marker + verbatim error lines
//                               + tail, always <= maxChars.
// Error lines are kept whole (never cut mid-line); whole error lines that do
// not fit the error block are counted in the marker instead of being clipped.
function compressToolResult(text, maxChars) {
  const src = toText(text);
  const cap = Number(maxChars);
  if (!Number.isSafeInteger(cap) || cap <= 0) return '';
  if (src.length <= cap) return src;
  if (cap < COMPRESS_MIN_CAP) return headTruncate(src, cap);

  const errLines = extractErrorLines(src);
  const errCap = Math.floor(cap * ERROR_BLOCK_SHARE);
  const kept = [];
  let errChars = 0;
  let errOmittedLines = 0;
  for (const line of errLines) {
    const want = line.length + 1;
    if (errChars + want <= errCap) {
      kept.push(line);
      errChars += want;
    } else {
      errOmittedLines += 1;
    }
  }

  // Head/tail split the remainder (60/40). The marker text depends on the
  // elided count, which depends on headLen; iterate to converge, then enforce
  // the cap by shrinking head/tail — never by slicing into the error block.
  const errText = kept.length > 0 ? kept.join('\n') + '\n' : '';
  const buildMarker = (elided, keptCount, omittedCount) => {
    let m =
      '\n...[HHR: ~' + String(elided).padStart(7, ' ') + ' chars elided; ' +
      String(keptCount).padStart(3, ' ') + ' error line(s) verbatim below';
    if (omittedCount > 0) m += '; ' + omittedCount + ' error line(s) did not fit';
    return m + ']...\n';
  };
  let headLen = 0;
  let marker = '\n...[HHR: compressed]\n';
  for (let i = 0; i < 3; i++) {
    const room = Math.max(0, cap - errText.length - 96);
    headLen = Math.max(0, Math.min(Math.floor(room * 0.6), src.length));
    const estTailLen = Math.max(0, cap - headLen - marker.length - errText.length);
    const elided = Math.max(0, src.length - headLen - estTailLen - errText.length);
    marker = buildMarker(elided, kept.length, errOmittedLines);
  }

  let headText = sliceHeadSafe(src, headLen);
  let out = headText + marker + errText;
  let tailLen = cap - out.length;
  if (tailLen < 0) {
    // Over before the tail: take the overage out of the head, keep errors.
    headLen = Math.max(0, headText.length + tailLen);
    headText = sliceHeadSafe(src, headLen);
    out = headText + marker + errText;
    tailLen = cap - out.length;
    if (tailLen < 0) {
      // Still over (huge marker vs tiny cap): minimal honest marker, head 0.
      marker = '\n...[HHR: compressed; error info may be omitted]\n';
      out = marker + errText;
      tailLen = cap - out.length;
    }
  }
  if (tailLen > 0) out += sliceTailSafe(src, tailLen);
  return out.length > cap ? sliceHeadSafe(out, cap) : out;
}

// createContext({ budgetChars }) -> { budgetChars, allocate, compressToolResult, stats }
function createContext(options) {
  const opts = options || {};
  const raw = Number(opts.budgetChars);
  const budgetChars =
    Number.isSafeInteger(raw) && raw > 0 ? raw : DEFAULT_BUDGET_CHARS;

  const lastStats = { used: 0, dropped: 0, sections: 0, allocations: 0 };

  // allocate({ instructions, code, toolResults, history })
  //   instructions: string
  //   code:         string | string[] | {text}[]   (newest LAST in the array)
  //   toolResults:  string | {text, label?, ok?, exitCode?, error?}[] (newest LAST)
  //   history:      string | {role?, text}[]       (newest LAST)
  // -> { sections: [{name, kind, text, chars, truncated, dropped, ...}],
  //      used, dropped }
  // `used`  = total characters across section texts (<= budgetChars).
  // `dropped` = total source characters omitted (informational).
  function allocate(input) {
    const src = input || {};
    let remaining = budgetChars;
    const sections = [];
    let droppedChars = 0;

    // ---- 1. instructions (verbatim, highest priority) -------------------
    // If the instructions alone overflow the budget AND there is other
    // content to allocate, cap them at 60% of the budget so verbatim error
    // lines (priority 2) are always guaranteed room.
    const instructions = toText(src.instructions);
    const hasOtherContent =
      normalizeList(src.code).length +
        normalizeList(src.toolResults).length +
        normalizeList(src.history).length >
      0;
    if (instructions) {
      if (remaining <= 0) {
        droppedChars += instructions.length;
      } else {
        let allowance = remaining;
        if (instructions.length > remaining && hasOtherContent) {
          allowance = Math.min(remaining, Math.max(64, Math.floor(budgetChars * 0.6)));
        }
        const text =
          instructions.length <= allowance
            ? instructions
            : headTruncate(instructions, allowance);
        remaining -= text.length;
        droppedChars += instructions.length - text.length;
        sections.push({
          name: 'instructions',
          kind: 'instructions',
          text,
          chars: text.length,
          truncated: text.length < instructions.length,
          dropped: instructions.length - text.length,
        });
      }
    }

    // ---- 2. verbatim error lines ----------------------------------------
    const toolResults = normalizeList(src.toolResults);
    const history = normalizeList(src.history);
    const errLines = [];
    const seenErr = new Set();
    const pushErr = (line) => {
      if (line && !seenErr.has(line)) {
        seenErr.add(line);
        errLines.push(line);
      }
    };
    for (const tr of toolResults) {
      const text = toText(tr);
      if (!text) continue;
      const lines = extractErrorLines(text);
      for (const l of lines) pushErr(l);
      // An error-flagged result with no recognizable error lines still gets
      // its first lines preserved verbatim: it failed, the message matters.
      if (lines.length === 0 && isErrorResult(tr)) {
        for (const l of text.split(/\r?\n/).slice(0, 8)) pushErr(l);
      }
    }
    for (const h of history) {
      if (isErrorResult(h)) {
        for (const l of extractErrorLines(toText(h))) pushErr(l);
      }
    }

    if (errLines.length > 0) {
      let text = '';
      let truncated = false;
      for (const line of errLines) {
        const sep = text ? 1 : 0;
        const room = remaining - text.length - sep;
        if (!truncated && room > 0) {
          if (line.length <= room) {
            text += (sep ? '\n' : '') + line;
            continue;
          }
          const t = headTruncate(line, room); // only if one line alone exceeds the whole budget
          if (t) {
            text += (sep ? '\n' : '') + t;
            truncated = true;
          } else {
            truncated = true;
          }
          continue;
        }
        // dropped (does not fit, or block already truncated)
      }
      const fullLen = errLines.reduce((a, l) => a + l.length + 1, 0);
      const dropped = Math.max(0, fullLen - text.length);
      if (text) {
        remaining -= text.length;
        droppedChars += dropped;
        sections.push({
          name: 'errors',
          kind: 'errors',
          text,
          chars: text.length,
          truncated,
          dropped,
          errorLines: errLines.length,
        });
      } else {
        droppedChars += fullLen;
      }
    }

    // ---- 3. recent code (newest first; oldest dropped first) ------------
    const codeList = normalizeList(src.code).map(toText).filter(Boolean);
    let codeTight = false;
    for (let i = codeList.length - 1; i >= 0; i--) {
      const full = codeList[i];
      if (remaining <= 0) {
        droppedChars += full.length;
        continue;
      }
      let text;
      let truncated = false;
      if (!codeTight && full.length <= remaining) {
        text = full;
      } else if (!codeTight && remaining >= 256) {
        // First tight entry: keep a meaningful prefix (half of what is left,
        // capped at 8k) and mark the budget tight so older entries drop.
        const allowance = Math.min(8192, Math.floor(remaining / 2));
        text = headTruncate(full, Math.max(256, allowance));
        truncated = true;
        codeTight = true;
      } else {
        droppedChars += full.length;
        continue;
      }
      remaining -= text.length;
      droppedChars += full.length - text.length;
      sections.push({
        name: 'code:' + i,
        kind: 'code',
        index: i,
        newest: i === codeList.length - 1,
        text,
        chars: text.length,
        truncated,
        dropped: full.length - text.length,
      });
    }

    // ---- 4. tool results (newest first; oldest successful compressed first)
    let toolShrink = 4096;
    for (let i = toolResults.length - 1; i >= 0; i--) {
      const tr = toolResults[i];
      const full = toText(tr);
      if (!full) continue;
      const isErr = isErrorResult(tr);
      if (remaining <= 0) {
        droppedChars += full.length;
        continue;
      }
      let text;
      let truncated = false;
      let compressed = false;
      if (full.length <= remaining) {
        text = full;
      } else {
        // shrink halves per compression, so the OLDEST results are compressed
        // hardest; error-flagged results keep a higher floor.
        const floor = isErr ? 1024 : 256;
        const allowance = Math.min(remaining, Math.max(floor, toolShrink));
        if (allowance < 64) {
          droppedChars += full.length;
          continue;
        }
        text = compressToolResult(full, allowance);
        truncated = text.length < full.length;
        compressed = true;
        toolShrink = Math.max(256, Math.floor(toolShrink / 2));
      }
      remaining -= text.length;
      droppedChars += full.length - text.length;
      const label =
        tr && typeof tr === 'object' && typeof tr.label === 'string' && tr.label
          ? tr.label
          : String(i);
      sections.push({
        name: 'tool:' + label,
        kind: 'tool',
        index: i,
        error: isErr,
        text,
        chars: text.length,
        truncated,
        compressed,
        dropped: full.length - text.length,
      });
    }

    // ---- 5. history (newest first; oldest compressed, then dropped) -----
    let historyShrink = 2048;
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      const full = toText(h);
      if (!full) continue;
      if (remaining <= 0) {
        droppedChars += full.length;
        continue;
      }
      let text;
      let truncated = false;
      if (full.length <= remaining) {
        text = full;
      } else {
        const allowance = Math.min(remaining, Math.max(128, historyShrink));
        if (allowance < 64) {
          droppedChars += full.length;
          continue;
        }
        text = headTruncate(full, allowance);
        truncated = true;
        historyShrink = Math.max(128, Math.floor(historyShrink / 2));
      }
      remaining -= text.length;
      droppedChars += full.length - text.length;
      const role =
        h && typeof h === 'object' && typeof h.role === 'string' ? h.role : undefined;
      sections.push({
        name: 'history:' + (role ? role + ':' : '') + i,
        kind: 'history',
        index: i,
        role,
        text,
        chars: text.length,
        truncated,
        dropped: full.length - text.length,
      });
    }

    let used = 0;
    for (const s of sections) used += s.chars;
    lastStats.used = used;
    lastStats.dropped = droppedChars;
    lastStats.sections = sections.length;
    lastStats.allocations += 1;

    return { sections, used, dropped: droppedChars };
  }

  // stats() -> budget meter data for status.js / the context meter segment.
  function stats() {
    return {
      budgetChars,
      used: lastStats.used,
      dropped: lastStats.dropped,
      sections: lastStats.sections,
      free: budgetChars - lastStats.used,
      utilization:
        budgetChars > 0
          ? Math.round((lastStats.used / budgetChars) * 10000) / 10000
          : 0,
      allocations: lastStats.allocations,
    };
  }

  return {
    budgetChars,
    allocate,
    compressToolResult,
    stats,
  };
}

module.exports = { createContext, compressToolResult, extractErrorLines };
