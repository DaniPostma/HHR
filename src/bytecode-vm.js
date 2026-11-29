'use strict';

// bytecode compiler + static stack/jump verifier + stepping time-travel VM for workflows
// DO NOT drop OP 0..4 ids or tests will implode immediately, add new ops above 4
const OP = {
  HALT: 0,
  PUSH: 1,
  CALL: 2,
  JUMP_IF_ERR: 3,
  EMIT: 4,
  POP: 5,
  DUP: 6,
  SWAP: 7,
  LOAD: 8,
  STORE: 9,
  JUMP: 10,
  JUMP_IF_FALSE: 11,
  JUMP_IF_TRUE: 12,
  TRY_BEGIN: 13,
  TRY_END: 14,
  THROW: 15,
  LOOP_INIT: 16,
  LOOP_NEXT: 17,
  CHECKPOINT: 18,
  ROLLBACK: 19,
  ASSERT: 20,
  CAT: 21,
  GET_PROP: 22,
  SET_PROP: 23,
  NOT: 24,
  EQ: 25,
  LT: 26,
  GT: 27,
  ADD: 28,
  SUB: 29,
  NOOP: 30,
  YIELD: 31,
};

// reverse opcode table so disassembler + verifier errors aren't raw numeric gibberish
const OP_NAMES = {};
for (const key of Object.keys(OP)) {
  OP_NAMES[OP[key]] = key;
}

// static verifier checks jump targets, stack underflow, try/catch balance, and dead blocks before execution
function verifyBytecode(bytecode, options = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(bytecode)) {
    errors.push({ pc: -1, code: 'not-array', message: 'Bytecode program must be an array of instructions.' });
    return { ok: false, errors, warnings, maxStackDepth: 0, reachableCount: 0 };
  }
  if (bytecode.length === 0) {
    warnings.push({ pc: 0, code: 'empty-program', message: 'Bytecode array is empty.' });
    return { ok: true, errors, warnings, maxStackDepth: 0, reachableCount: 0 };
  }
  const handlers = options && options.handlers && typeof options.handlers === 'object' ? options.handlers : null;
  const maxInstructions = Math.max(1, Math.floor(Number(options.maxInstructions) || 65536));
  if (bytecode.length > maxInstructions) {
    errors.push({ pc: bytecode.length - 1, code: 'too-large', message: `Program exceeds ${maxInstructions} instruction limit.` });
  }

  let tryBalance = 0;
  let hasHalt = false;
  // track min/max stack depth at every instruction via BFS worklist so branches don't corrupt stack heights
  const visited = new Array(bytecode.length).fill(false);
  const entryDepths = new Array(bytecode.length).fill(-1);

  for (let i = 0; i < bytecode.length; i++) {
    const ins = bytecode[i];
    if (!ins || typeof ins !== 'object') {
      errors.push({ pc: i, code: 'bad-instruction', message: `Instruction at pc=${i} is not an object.` });
      continue;
    }
    const op = ins.op;
    if (!Number.isInteger(op) || !OP_NAMES[op]) {
      errors.push({ pc: i, code: 'unknown-opcode', message: `Unknown opcode "${String(op)}" at pc=${i}.` });
      continue;
    }
    if (op === OP.HALT) hasHalt = true;
    // verify jump offsets lie within valid [0, bytecode.length - 1]
    if (op === OP.JUMP || op === OP.JUMP_IF_ERR || op === OP.JUMP_IF_FALSE || op === OP.JUMP_IF_TRUE || op === OP.TRY_BEGIN || op === OP.LOOP_NEXT) {
      const target = op === OP.TRY_BEGIN ? ins.catchTarget : ins.target;
      if (!Number.isInteger(target) || target < 0 || target >= bytecode.length) {
        errors.push({ pc: i, code: 'bad-jump-target', message: `Invalid target "${String(target)}" for ${OP_NAMES[op]} at pc=${i}.` });
      }
      if ((op === OP.JUMP || op === OP.JUMP_IF_ERR || op === OP.JUMP_IF_FALSE || op === OP.JUMP_IF_TRUE) && target === i) {
        warnings.push({ pc: i, code: 'self-loop', message: `${OP_NAMES[op]} at pc=${i} jumps to itself.` });
      }
    }
    if (op === OP.CALL) {
      if (typeof ins.name !== 'string' || !ins.name.trim()) {
        errors.push({ pc: i, code: 'missing-handler-name', message: `CALL at pc=${i} missing handler name.` });
      } else if (handlers && typeof handlers[ins.name] !== 'function') {
        warnings.push({ pc: i, code: 'unbound-handler', message: `CALL handler "${ins.name}" not currently registered.` });
      }
    }
    if (op === OP.LOAD || op === OP.STORE) {
      if (typeof ins.name !== 'string' || !ins.name.trim()) {
        errors.push({ pc: i, code: 'missing-var-name', message: `${OP_NAMES[op]} at pc=${i} requires a variable name.` });
      }
    }
    if (op === OP.TRY_BEGIN) tryBalance += 1;
    if (op === OP.TRY_END) {
      tryBalance -= 1;
      if (tryBalance < 0) {
        errors.push({ pc: i, code: 'unbalanced-try-end', message: `TRY_END without matching TRY_BEGIN at pc=${i}.` });
        tryBalance = 0;
      }
    }
  }
  if (tryBalance > 0) {
    warnings.push({ pc: bytecode.length - 1, code: 'unclosed-try', message: `${tryBalance} unclosed TRY_BEGIN block(s) remaining at end of program.` });
  }
  if (!hasHalt) {
    warnings.push({ pc: bytecode.length - 1, code: 'missing-halt', message: 'Program has no explicit HALT instruction (falls off end).' });
  }

  // abstract stack simulation across reachable edges
  let maxDepth = 0;
  let reachableCount = 0;
  const worklist = [{ pc: 0, depth: 0 }];
  while (worklist.length && reachableCount < maxInstructions * 2) {
    const item = worklist.pop();
    const pc = item.pc;
    let depth = item.depth;
    if (pc < 0 || pc >= bytecode.length) continue;
    if (visited[pc]) {
      if (entryDepths[pc] !== depth) {
        warnings.push({ pc, code: 'stack-depth-mismatch', message: `Control paths converge at pc=${pc} with depths ${entryDepths[pc]} vs ${depth}.` });
      }
      continue;
    }
    visited[pc] = true;
    entryDepths[pc] = depth;
    reachableCount += 1;
    const ins = bytecode[pc];
    if (!ins || typeof ins !== 'object') continue;
    const op = ins.op;
    // update simulated operand stack depth per opcode
    if (op === OP.PUSH || op === OP.LOAD || op === OP.LOOP_INIT) {
      depth += 1;
    } else if (op === OP.POP || op === OP.STORE || op === OP.JUMP_IF_FALSE || op === OP.JUMP_IF_TRUE || op === OP.THROW || op === OP.ASSERT) {
      if (depth < 1) errors.push({ pc, code: 'stack-underflow', message: `${OP_NAMES[op]} at pc=${pc} may underflow stack.` });
      depth = Math.max(0, depth - 1);
    } else if (op === OP.DUP) {
      if (depth < 1) errors.push({ pc, code: 'stack-underflow', message: `DUP at pc=${pc} requires 1 stack item.` });
      depth += 1;
    } else if (op === OP.SWAP || op === OP.CALL || op === OP.NOT || op === OP.GET_PROP) {
      // CALL pops 1 arg and pushes 1 return value (net 0, needs >=1)
      if (op === OP.SWAP && depth < 2) errors.push({ pc, code: 'stack-underflow', message: `SWAP at pc=${pc} requires 2 stack items.` });
      if (op === OP.CALL && depth < 1) warnings.push({ pc, code: 'call-empty-stack', message: `CALL "${ins.name}" at pc=${pc} pops undefined from empty stack.` });
    } else if (op === OP.CAT || op === OP.EQ || op === OP.LT || op === OP.GT || op === OP.ADD || op === OP.SUB) {
      if (depth < 2) errors.push({ pc, code: 'stack-underflow', message: `${OP_NAMES[op]} at pc=${pc} requires 2 stack operands.` });
      depth = Math.max(1, depth - 1);
    } else if (op === OP.SET_PROP) {
      if (depth < 2) errors.push({ pc, code: 'stack-underflow', message: `SET_PROP at pc=${pc} requires object + value on stack.` });
      depth = Math.max(0, depth - 1);
    }
    if (depth > maxDepth) maxDepth = depth;

    if (op === OP.HALT || op === OP.THROW) continue;
    if (op === OP.JUMP) {
      if (Number.isInteger(ins.target)) worklist.push({ pc: ins.target, depth });
      continue;
    }
    if (op === OP.JUMP_IF_ERR || op === OP.JUMP_IF_FALSE || op === OP.JUMP_IF_TRUE || op === OP.LOOP_NEXT) {
      if (Number.isInteger(ins.target)) worklist.push({ pc: ins.target, depth });
      if (pc + 1 < bytecode.length) worklist.push({ pc: pc + 1, depth });
      continue;
    }
    if (op === OP.TRY_BEGIN) {
      if (Number.isInteger(ins.catchTarget)) worklist.push({ pc: ins.catchTarget, depth: depth + 1 });
      if (pc + 1 < bytecode.length) worklist.push({ pc: pc + 1, depth });
      continue;
    }
    if (pc + 1 < bytecode.length) worklist.push({ pc: pc + 1, depth });
  }

  for (let i = 0; i < bytecode.length; i++) {
    if (!visited[i]) {
      warnings.push({ pc: i, code: 'unreachable', message: `Dead instruction (${OP_NAMES[bytecode[i] && bytecode[i].op] || '?'}) at pc=${i}.` });
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    maxStackDepth: maxDepth,
    reachableCount,
  };
}

// converts readable HHR text assembly (@labels, comments, strings, JSON) into bytecode array
function assemble(sourceText) {
  const rawLines = String(sourceText == null ? '' : sourceText).split(/\r?\n/);
  const labels = new Map();
  const parsedRows = [];
  let pcCounter = 0;

  // pass 1: strip comments & capture @label targets before emitting instructions
  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
    let line = rawLines[lineIdx];
    // strip ';' or '//' comments carefully outside quotes
    let inQuote = false;
    let quoteChar = '';
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (inQuote) {
        if (ch === '\\') { c += 1; continue; }
        if (ch === quoteChar) inQuote = false;
        continue;
      }
      if (ch === '"' || ch === "'") { inQuote = true; quoteChar = ch; continue; }
      if (ch === ';' || (ch === '/' && line[c + 1] === '/')) {
        line = line.slice(0, c);
        break;
      }
    }
    line = line.trim();
    if (!line) continue;
    // label definitions end with ':' e.g. @retry: or loop_start:
    const labelMatch = line.match(/^(@?[A-Za-z_][A-Za-z0-9_.-]*):(?:\s*(.*))?$/);
    if (labelMatch) {
      labels.set(labelMatch[1], pcCounter);
      line = String(labelMatch[2] || '').trim();
      if (!line) continue;
    }
    parsedRows.push({ lineIdx: lineIdx + 1, text: line, pc: pcCounter });
    pcCounter += 1;
  }

  // parse single literal operand safely without eval()
  const parseOperand = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return undefined;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null') return null;
    if (/^-?\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
      try { return JSON.parse(s); } catch (_) {}
    }
    if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
      return s.slice(1, -1).replace(/\\'/g, "'");
    }
    return s;
  };

  // pass 2: lower mnemonics into numeric OP records and resolve label offsets
  const bytecode = [];
  for (let i = 0; i < parsedRows.length; i++) {
    const row = parsedRows[i];
    const spaceIdx = row.text.search(/\s/);
    const mnemonic = (spaceIdx === -1 ? row.text : row.text.slice(0, spaceIdx)).toUpperCase();
    const argRaw = spaceIdx === -1 ? '' : row.text.slice(spaceIdx + 1).trim();
    const opCode = OP[mnemonic];
    if (!Number.isInteger(opCode)) {
      throw new Error(`Assembler error at line ${row.lineIdx}: unknown opcode "${mnemonic}"`);
    }
    const resolveTarget = (tok) => {
      if (labels.has(tok)) return labels.get(tok);
      const num = Number(tok);
      if (Number.isInteger(num) && num >= 0) return num;
      throw new Error(`Assembler error at line ${row.lineIdx}: unresolved jump target "${tok}"`);
    };

    if (opCode === OP.PUSH || opCode === OP.EMIT || opCode === OP.CHECKPOINT || opCode === OP.ASSERT || opCode === OP.YIELD) {
      bytecode.push({ op: opCode, val: parseOperand(argRaw) });
    } else if (opCode === OP.CALL || opCode === OP.LOAD || opCode === OP.STORE || opCode === OP.GET_PROP || opCode === OP.SET_PROP) {
      bytecode.push({ op: opCode, name: String(parseOperand(argRaw) || '') });
    } else if (opCode === OP.JUMP || opCode === OP.JUMP_IF_ERR || opCode === OP.JUMP_IF_FALSE || opCode === OP.JUMP_IF_TRUE || opCode === OP.LOOP_NEXT) {
      bytecode.push({ op: opCode, target: resolveTarget(argRaw) });
    } else if (opCode === OP.TRY_BEGIN) {
      bytecode.push({ op: opCode, catchTarget: resolveTarget(argRaw) });
    } else if (opCode === OP.LOOP_INIT) {
      const limit = Number(parseOperand(argRaw));
      bytecode.push({ op: opCode, count: Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 1 });
    } else {
      bytecode.push({ op: opCode });
    }
  }
  return bytecode;
}

// dumps readable bytecode listing with pc indices, opcode names, and jump arrows
function disassemble(bytecode) {
  if (!Array.isArray(bytecode)) return [];
  const lines = [];
  for (let i = 0; i < bytecode.length; i++) {
    const ins = bytecode[i] || {};
    const name = OP_NAMES[ins.op] || `OP_${String(ins.op)}`;
    const pcStr = String(i).padStart(4, '0');
    let operand = '';
    if (ins.val !== undefined) {
      try { operand = JSON.stringify(ins.val); } catch (_) { operand = String(ins.val); }
    } else if (ins.name !== undefined) {
      operand = String(ins.name);
    } else if (ins.target !== undefined) {
      operand = `-> @${String(ins.target).padStart(4, '0')}`;
    } else if (ins.catchTarget !== undefined) {
      operand = `catch -> @${String(ins.catchTarget).padStart(4, '0')}`;
    } else if (ins.count !== undefined) {
      operand = `count=${ins.count}`;
    }
    lines.push(`${pcStr}: ${name.padEnd(14)}${operand}`);
  }
  return lines;
}

// compiles structured workflow plans ({ title, steps: [{ id, title, toolHint, retry }] }) into verifiable VM bytecode
function compileWorkflowPlan(plan, options = {}) {
  const safePlan = plan && typeof plan === 'object' ? plan : {};
  const rawSteps = Array.isArray(safePlan.steps) ? safePlan.steps : [];
  const summary = String(safePlan.summary || safePlan.title || 'Workflow').slice(0, 120);
  const bytecode = [];

  bytecode.push({ op: OP.EMIT, val: { type: 'workflow:begin', title: summary, total: rawSteps.length } });
  bytecode.push({ op: OP.PUSH, val: summary });
  bytecode.push({ op: OP.STORE, name: '__workflow_title' });

  for (let i = 0; i < rawSteps.length; i++) {
    const step = rawSteps[i] && typeof rawSteps[i] === 'object' ? rawSteps[i] : { title: String(rawSteps[i] || `Step ${i + 1}`) };
    const stepId = String(step.id || `step_${i + 1}`);
    const stepTitle = String(step.title || stepId);
    const handlerName = String(step.handler || step.toolHint || options.defaultHandler || 'execute_step');
    const stepPayload = {
      id: stepId,
      index: i,
      title: stepTitle,
      toolHint: String(step.toolHint || ''),
      kind: String(step.kind || 'build'),
    };

    bytecode.push({ op: OP.CHECKPOINT, val: `before_${stepId}` });
    bytecode.push({ op: OP.EMIT, val: { type: 'step:start', id: stepId, index: i, title: stepTitle } });
    bytecode.push({ op: OP.PUSH, val: stepPayload });
    bytecode.push({ op: OP.CALL, name: handlerName });

    // wire automatic error recovery branch if step allows retry or rollback
    const errJumpIdx = bytecode.length;
    bytecode.push({ op: OP.JUMP_IF_ERR, target: 0 }); // patched below
    bytecode.push({ op: OP.STORE, name: `result_${stepId}` });
    bytecode.push({ op: OP.EMIT, val: { type: 'step:done', id: stepId, index: i } });
    const skipRecoverIdx = bytecode.length;
    bytecode.push({ op: OP.JUMP, target: 0 }); // patched below

    // error recovery landing pad
    const recoverTarget = bytecode.length;
    bytecode[errJumpIdx].target = recoverTarget;
    bytecode.push({ op: OP.POP }); // discard raw Error object after recording failure event
    bytecode.push({ op: OP.EMIT, val: { type: 'step:failed', id: stepId, index: i, recoverable: Boolean(step.retryOnFail) } });
    if (step.rollbackOnFail) {
      bytecode.push({ op: OP.ROLLBACK, val: `before_${stepId}` });
    }
    const afterRecover = bytecode.length;
    bytecode[skipRecoverIdx].target = afterRecover;
  }

  bytecode.push({ op: OP.EMIT, val: { type: 'workflow:done', title: summary } });
  bytecode.push({ op: OP.PUSH, val: { ok: true, title: summary, steps: rawSteps.length } });
  bytecode.push({ op: OP.HALT });
  return bytecode;
}

// deep copy helper for VM state values without crashing on Error instances or cyclic objects
function cloneVmValue(val, depth = 0) {
  if (depth > 8 || val == null || typeof val !== 'object') return val;
  if (val instanceof Error) {
    const errCopy = new Error(val.message);
    errCopy.name = val.name;
    return errCopy;
  }
  if (Array.isArray(val)) return val.map((item) => cloneVmValue(item, depth + 1));
  const out = {};
  const keys = Object.keys(val);
  for (let i = 0; i < keys.length; i++) {
    out[keys[i]] = cloneVmValue(val[keys[i]], depth + 1);
  }
  return out;
}

// deterministic stepping VM with checkpoints, try/catch unwinding, loop counters, gas limits, and trace log
class WorkflowVM {
  constructor(handlers = {}, options = {}) {
    this.handlers = handlers && typeof handlers === 'object' ? { ...handlers } : {};
    this.stack = [];
    this.locals = new Map();
    this.events = [];
    this.catchStack = [];
    this.loopStack = [];
    this.snapshots = new Map();
    this.trace = [];
    this.pc = 0;
    this.halted = false;
    this.cycles = 0;
    this.maxCycles = Math.max(32, Math.floor(Number(options.maxCycles) || 50000));
    this.maxStack = Math.max(16, Math.floor(Number(options.maxStack) || 4096));
    this.maxTrace = Math.max(0, Math.floor(Number(options.maxTrace) || 512));
  }

  registerHandler(name, fn) {
    if (!name || typeof fn !== 'function') throw new Error('WorkflowVM.registerHandler requires (name, fn).');
    this.handlers[String(name)] = fn;
    return this;
  }

  reset(initialLocals = null) {
    this.stack = [];
    this.locals = new Map();
    if (initialLocals && typeof initialLocals === 'object') {
      for (const k of Object.keys(initialLocals)) this.locals.set(k, initialLocals[k]);
    }
    this.events = [];
    this.catchStack = [];
    this.loopStack = [];
    this.snapshots = new Map();
    this.trace = [];
    this.pc = 0;
    this.halted = false;
    this.cycles = 0;
    return this;
  }

  captureSnapshot(label = 'auto') {
    const snap = {
      label: String(label || 'auto'),
      pc: this.pc,
      cycles: this.cycles,
      stack: this.stack.map((v) => cloneVmValue(v)),
      locals: Array.from(this.locals.entries()).map(([k, v]) => [k, cloneVmValue(v)]),
      eventsCount: this.events.length,
      catchStack: this.catchStack.map((c) => ({ ...c })),
      loopStack: this.loopStack.map((l) => ({ ...l })),
    };
    this.snapshots.set(snap.label, snap);
    return snap;
  }

  restoreSnapshot(label) {
    const snap = this.snapshots.get(String(label || ''));
    if (!snap) return false;
    this.pc = snap.pc;
    this.stack = snap.stack.map((v) => cloneVmValue(v));
    this.locals = new Map(snap.locals.map(([k, v]) => [k, cloneVmValue(v)]));
    this.catchStack = snap.catchStack.map((c) => ({ ...c }));
    this.loopStack = snap.loopStack.map((l) => ({ ...l }));
    this.halted = false;
    this.events.push({ type: 'vm:rollback', label: snap.label, pc: snap.pc });
    return true;
  }

  _push(val) {
    if (this.stack.length >= this.maxStack) {
      throw new Error(`WorkflowVM stack overflow (limit ${this.maxStack})`);
    }
    this.stack.push(val);
  }

  _pop() {
    return this.stack.pop();
  }

  _unwindOrThrow(err) {
    const errorVal = err instanceof Error ? err : new Error(String(err));
    if (this.catchStack.length > 0) {
      const frame = this.catchStack.pop();
      this.stack.length = Math.min(this.stack.length, frame.stackDepth);
      this._push(errorVal);
      this.pc = frame.catchTarget;
      return true;
    }
    throw errorVal;
  }

  _recordTrace(pcBefore, ins) {
    if (this.maxTrace <= 0) return;
    this.trace.push({
      cycle: this.cycles,
      pc: pcBefore,
      op: OP_NAMES[ins && ins.op] || String(ins && ins.op),
      stackDepth: this.stack.length,
    });
    if (this.trace.length > this.maxTrace) this.trace.shift();
  }

  // executes ONE instruction synchronously; handles ALL 32 opcodes cleanly
  step(bytecode) {
    if (this.halted || !Array.isArray(bytecode) || this.pc < 0 || this.pc >= bytecode.length) {
      this.halted = true;
      return false;
    }
    if (this.cycles >= this.maxCycles) {
      throw new Error(`WorkflowVM cycle budget exceeded (${this.maxCycles} instructions)`);
    }
    const pcBefore = this.pc;
    const ins = bytecode[this.pc++];
    this.cycles += 1;
    if (!ins || typeof ins !== 'object') {
      throw new Error(`Invalid VM instruction at pc=${pcBefore}`);
    }
    this._recordTrace(pcBefore, ins);

    const op = ins.op;
    if (op === OP.HALT) {
      this.halted = true;
      return false;
    }
    if (op === OP.NOOP || op === OP.YIELD) {
      return !this.halted;
    }
    if (op === OP.PUSH) {
      this._push(ins.val);
      return true;
    }
    if (op === OP.POP) {
      this._pop();
      return true;
    }
    if (op === OP.DUP) {
      const top = this.stack.length ? this.stack[this.stack.length - 1] : undefined;
      this._push(top);
      return true;
    }
    if (op === OP.SWAP) {
      if (this.stack.length >= 2) {
        const len = this.stack.length;
        const tmp = this.stack[len - 1];
        this.stack[len - 1] = this.stack[len - 2];
        this.stack[len - 2] = tmp;
      }
      return true;
    }
    if (op === OP.LOAD) {
      this._push(this.locals.get(String(ins.name || '')));
      return true;
    }
    if (op === OP.STORE) {
      this.locals.set(String(ins.name || ''), this._pop());
      return true;
    }
    if (op === OP.EMIT) {
      this.events.push(ins.val);
      return true;
    }
    if (op === OP.CALL) {
      const fn = this.handlers[ins.name];
      if (!fn) {
        this._unwindOrThrow(new Error(`Unknown VM handler: ${ins.name}`));
        return true;
      }
      const arg = this._pop();
      try {
        const res = fn(arg, { locals: this.locals, events: this.events, vm: this });
        this._push(res);
      } catch (err) {
        if (this.catchStack.length > 0) {
          this._unwindOrThrow(err);
        } else {
          // keep legacy VM contract intact when bytecode guards CALL with JUMP_IF_ERR instead of TRY_BEGIN
          const nextIns = bytecode[this.pc];
          if (nextIns && nextIns.op === OP.JUMP_IF_ERR) {
            this._push(err instanceof Error ? err : new Error(String(err)));
          } else {
            throw err;
          }
        }
      }
      return true;
    }
    if (op === OP.JUMP) {
      this.pc = ins.target;
      return true;
    }
    if (op === OP.JUMP_IF_ERR) {
      if (this.stack[this.stack.length - 1] instanceof Error) {
        this.pc = ins.target;
      }
      return true;
    }
    if (op === OP.JUMP_IF_FALSE) {
      if (!this._pop()) this.pc = ins.target;
      return true;
    }
    if (op === OP.JUMP_IF_TRUE) {
      if (this._pop()) this.pc = ins.target;
      return true;
    }
    if (op === OP.TRY_BEGIN) {
      this.catchStack.push({ catchTarget: ins.catchTarget, stackDepth: this.stack.length });
      return true;
    }
    if (op === OP.TRY_END) {
      if (this.catchStack.length) this.catchStack.pop();
      return true;
    }
    if (op === OP.THROW) {
      this._unwindOrThrow(this._pop());
      return true;
    }
    if (op === OP.LOOP_INIT) {
      const limit = Math.max(0, Math.floor(Number(ins.count) || 0));
      this.loopStack.push({ index: 0, limit });
      this._push(0);
      return true;
    }
    if (op === OP.LOOP_NEXT) {
      const frame = this.loopStack[this.loopStack.length - 1];
      if (!frame) return true;
      frame.index += 1;
      if (frame.index < frame.limit) {
        this.pc = ins.target;
      } else {
        this.loopStack.pop();
      }
      return true;
    }
    if (op === OP.CHECKPOINT) {
      this.captureSnapshot(ins.val || `pc_${pcBefore}`);
      return true;
    }
    if (op === OP.ROLLBACK) {
      this.restoreSnapshot(ins.val || '');
      return true;
    }
    if (op === OP.ASSERT) {
      const cond = this._pop();
      if (!cond) {
        this._unwindOrThrow(new Error(String(ins.val || `VM assertion failed at pc=${pcBefore}`)));
      }
      return true;
    }
    if (op === OP.CAT) {
      const b = this._pop();
      const a = this._pop();
      this._push(String(a == null ? '' : a) + String(b == null ? '' : b));
      return true;
    }
    if (op === OP.GET_PROP) {
      const obj = this._pop();
      this._push(obj && typeof obj === 'object' ? obj[ins.name] : undefined);
      return true;
    }
    if (op === OP.SET_PROP) {
      const val = this._pop();
      const obj = this._pop();
      if (obj && typeof obj === 'object') obj[ins.name] = val;
      this._push(obj);
      return true;
    }
    if (op === OP.NOT) {
      this._push(!this._pop());
      return true;
    }
    if (op === OP.EQ) {
      const b = this._pop();
      const a = this._pop();
      this._push(a === b);
      return true;
    }
    if (op === OP.LT) {
      const b = Number(this._pop());
      const a = Number(this._pop());
      this._push(a < b);
      return true;
    }
    if (op === OP.GT) {
      const b = Number(this._pop());
      const a = Number(this._pop());
      this._push(a > b);
      return true;
    }
    if (op === OP.ADD) {
      const b = Number(this._pop());
      const a = Number(this._pop());
      this._push(a + b);
      return true;
    }
    if (op === OP.SUB) {
      const b = Number(this._pop());
      const a = Number(this._pop());
      this._push(a - b);
      return true;
    }
    throw new Error(`Unhandled VM opcode ${String(op)} at pc=${pcBefore}`);
  }

  // synchronous execution preserving exact `{ stack, events }` return shape (also exposes trace/cycles/locals)
  run(bytecode, options = {}) {
    if (!Array.isArray(bytecode)) throw new Error('WorkflowVM.run expects a bytecode array.');
    if (options && options.verify) {
      const check = verifyBytecode(bytecode, { handlers: this.handlers });
      if (!check.ok) throw new Error(`Bytecode verification failed: ${check.errors.map((e) => e.message).join('; ')}`);
    }
    this.pc = 0;
    this.halted = false;
    this.events = [];
    this.cycles = 0;
    while (!this.halted && this.pc < bytecode.length) {
      const cont = this.step(bytecode);
      if (!cont) break;
    }
    return {
      stack: this.stack,
      events: this.events,
      cycles: this.cycles,
      trace: this.trace.slice(),
      locals: Object.fromEntries(this.locals.entries()),
    };
  }

  // async execution supporting Promise-returning handlers for real tool/workflow steps
  async runAsync(bytecode, options = {}) {
    if (!Array.isArray(bytecode)) throw new Error('WorkflowVM.runAsync expects a bytecode array.');
    if (options && options.verify) {
      const check = verifyBytecode(bytecode, { handlers: this.handlers });
      if (!check.ok) throw new Error(`Bytecode verification failed: ${check.errors.map((e) => e.message).join('; ')}`);
    }
    this.pc = 0;
    this.halted = false;
    this.events = [];
    this.cycles = 0;
    while (!this.halted && this.pc < bytecode.length) {
      const ins = bytecode[this.pc];
      if (ins && ins.op === OP.CALL) {
        const pcBefore = this.pc;
        this.pc += 1;
        this.cycles += 1;
        if (this.cycles > this.maxCycles) throw new Error(`WorkflowVM cycle budget exceeded (${this.maxCycles})`);
        this._recordTrace(pcBefore, ins);
        const fn = this.handlers[ins.name];
        if (!fn) {
          this._unwindOrThrow(new Error(`Unknown VM handler: ${ins.name}`));
          continue;
        }
        const arg = this._pop();
        try {
          const awaited = await fn(arg, { locals: this.locals, events: this.events, vm: this });
          this._push(awaited);
        } catch (err) {
          if (this.catchStack.length > 0) this._unwindOrThrow(err);
          else {
            const nextIns = bytecode[this.pc];
            if (nextIns && nextIns.op === OP.JUMP_IF_ERR) this._push(err instanceof Error ? err : new Error(String(err)));
            else throw err;
          }
        }
        continue;
      }
      const cont = this.step(bytecode);
      if (!cont) break;
      if (ins && ins.op === OP.YIELD) {
        await new Promise((r) => setImmediate(r));
      }
    }
    return {
      stack: this.stack,
      events: this.events,
      cycles: this.cycles,
      trace: this.trace.slice(),
      locals: Object.fromEntries(this.locals.entries()),
    };
  }
}

// bytecode peephole optimizer: strips NOOPs, folds constant PUSH+PUSH+(ADD|SUB|EQ|LT|GT|CAT|NOT), and remaps jumps safely
function optimizeBytecode(bytecode) {
  if (!Array.isArray(bytecode) || !bytecode.length) return [];
  // keep original array untouched so snapshots/debuggers never get mutated underneath
  const cloned = bytecode.map((ins) => (ins && typeof ins === 'object' ? { ...ins } : ins));
  const jumpOps = new Set([OP.JUMP, OP.JUMP_IF_ERR, OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE, OP.LOOP_NEXT]);

  // pass 1: fold deterministic constant arithmetic/string pairs before stripping NOOPs so indices stay trivial
  let foldedCount = 0;
  for (let i = 0; i + 2 < cloned.length; i++) {
    const a = cloned[i];
    const b = cloned[i + 1];
    const c = cloned[i + 2];
    if (!a || !b || !c) continue;
    if (a.op === OP.PUSH && b.op === OP.PUSH) {
      if (c.op === OP.ADD && typeof a.val === 'number' && typeof b.val === 'number') {
        cloned[i] = { op: OP.PUSH, val: a.val + b.val };
        cloned[i + 1] = { op: OP.NOOP };
        cloned[i + 2] = { op: OP.NOOP };
        foldedCount += 1;
      } else if (c.op === OP.SUB && typeof a.val === 'number' && typeof b.val === 'number') {
        cloned[i] = { op: OP.PUSH, val: a.val - b.val };
        cloned[i + 1] = { op: OP.NOOP };
        cloned[i + 2] = { op: OP.NOOP };
        foldedCount += 1;
      } else if (c.op === OP.CAT) {
        cloned[i] = { op: OP.PUSH, val: String(a.val == null ? '' : a.val) + String(b.val == null ? '' : b.val) };
        cloned[i + 1] = { op: OP.NOOP };
        cloned[i + 2] = { op: OP.NOOP };
        foldedCount += 1;
      } else if (c.op === OP.EQ) {
        cloned[i] = { op: OP.PUSH, val: a.val === b.val };
        cloned[i + 1] = { op: OP.NOOP };
        cloned[i + 2] = { op: OP.NOOP };
        foldedCount += 1;
      } else if (c.op === OP.LT && typeof a.val === 'number' && typeof b.val === 'number') {
        cloned[i] = { op: OP.PUSH, val: a.val < b.val };
        cloned[i + 1] = { op: OP.NOOP };
        cloned[i + 2] = { op: OP.NOOP };
        foldedCount += 1;
      } else if (c.op === OP.GT && typeof a.val === 'number' && typeof b.val === 'number') {
        cloned[i] = { op: OP.PUSH, val: a.val > b.val };
        cloned[i + 1] = { op: OP.NOOP };
        cloned[i + 2] = { op: OP.NOOP };
        foldedCount += 1;
      }
    }
  }

  // pass 2: delete NOOP instructions only when they are not direct jump targets (or remap targets accurately)
  const oldToNew = new Array(cloned.length).fill(0);
  const compacted = [];
  for (let i = 0; i < cloned.length; i++) {
    oldToNew[i] = compacted.length;
    const ins = cloned[i];
    if (ins && ins.op === OP.NOOP) continue;
    compacted.push(ins);
  }
  const endPos = Math.max(0, compacted.length - 1);
  // rewrite jump/catch offsets to compacted slots (clamp any NOOP-landing jump to nearest following op)
  for (let i = 0; i < compacted.length; i++) {
    const ins = compacted[i];
    if (!ins) continue;
    if (jumpOps.has(ins.op) && Number.isInteger(ins.target)) {
      const mapped = ins.target >= 0 && ins.target < oldToNew.length ? oldToNew[ins.target] : endPos;
      ins.target = Math.min(endPos, Math.max(0, mapped));
    } else if (ins.op === OP.TRY_BEGIN && Number.isInteger(ins.catchTarget)) {
      const mapped = ins.catchTarget >= 0 && ins.catchTarget < oldToNew.length ? oldToNew[ins.catchTarget] : endPos;
      ins.catchTarget = Math.min(endPos, Math.max(0, mapped));
    }
  }
  compacted.foldedCount = foldedCount;
  return compacted;
}

// simple deterministic FNV-1a 32-bit hash for serialized bytecode envelope verification (zero crypto import needed)
function computeBytecodeChecksum(bytecode) {
  let hash = 0x811c9dc5;
  const serialized = JSON.stringify(Array.isArray(bytecode) ? bytecode : []);
  for (let i = 0; i < serialized.length; i++) {
    hash ^= serialized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function serializeProgram(bytecode, meta = {}) {
  const safe = Array.isArray(bytecode) ? bytecode : [];
  return JSON.stringify({
    format: 'hhr-vm-v1',
    checksum: computeBytecodeChecksum(safe),
    createdAt: Date.now(),
    meta: meta && typeof meta === 'object' ? meta : {},
    bytecode: safe,
  });
}

function deserializeProgram(raw) {
  let parsed = null;
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch (err) {
    throw new Error(`Invalid serialized VM program JSON: ${err && err.message ? err.message : String(err)}`);
  }
  if (!parsed || typeof parsed !== 'object' || parsed.format !== 'hhr-vm-v1' || !Array.isArray(parsed.bytecode)) {
    throw new Error('Invalid VM program envelope.');
  }
  const actual = computeBytecodeChecksum(parsed.bytecode);
  if (parsed.checksum && parsed.checksum !== actual) {
    throw new Error(`VM bytecode checksum mismatch (expected ${parsed.checksum}, got ${actual}).`);
  }
  const verification = verifyBytecode(parsed.bytecode);
  if (!verification.ok) {
    throw new Error(`Loaded VM bytecode failed verification: ${verification.errors.map((e) => e.message).join('; ')}`);
  }
  return { bytecode: parsed.bytecode, meta: parsed.meta || {}, checksum: actual, verification };
}

// compiles a tiny linear/branching workflow pipeline DSL string into executable bytecode
// syntax example: "step search search_files | step edit edit_file ?rollback | step test run_command"
function compilePipelineDsl(dslText) {
  const parts = String(dslText == null ? '' : dslText).split('|').map((s) => s.trim()).filter(Boolean);
  const steps = [];
  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    const tokens = raw.split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    let cursor = tokens[0].toLowerCase() === 'step' ? 1 : 0;
    const id = tokens[cursor] || `stage_${i + 1}`;
    cursor += 1;
    const toolHint = tokens[cursor] && !tokens[cursor].startsWith('?') ? tokens[cursor] : '';
    if (toolHint) cursor += 1;
    let rollbackOnFail = false;
    let retryOnFail = false;
    for (let k = cursor; k < tokens.length; k++) {
      if (tokens[k] === '?rollback') rollbackOnFail = true;
      else if (tokens[k] === '?retry') retryOnFail = true;
    }
    steps.push({
      id,
      title: `${id}${toolHint ? ` (${toolHint})` : ''}`,
      toolHint,
      rollbackOnFail,
      retryOnFail,
    });
  }
  return compileWorkflowPlan({ summary: `DSL(${steps.length} stages)`, steps });
}

// runs a compiled workflow up to a cycle budget or breakpoint pc for interactive inspection/stepping
function stepDebuggerSession(vm, bytecode, options = {}) {
  if (!vm || typeof vm.step !== 'function') throw new Error('stepDebuggerSession requires a WorkflowVM instance.');
  const maxSteps = Math.max(1, Math.floor(Number(options.maxSteps) || 128));
  const breakpoints = new Set(Array.isArray(options.breakpoints) ? options.breakpoints.filter(Number.isInteger) : []);
  let executed = 0;
  while (executed < maxSteps && !vm.halted && vm.pc < bytecode.length) {
    if (executed > 0 && breakpoints.has(vm.pc)) {
      return { reason: 'breakpoint', pc: vm.pc, executed, halted: vm.halted, stackDepth: vm.stack.length };
    }
    const ok = vm.step(bytecode);
    executed += 1;
    if (!ok) {
      return { reason: 'halted', pc: vm.pc, executed, halted: true, stackDepth: vm.stack.length };
    }
  }
  return {
    reason: vm.halted || vm.pc >= bytecode.length ? 'halted' : 'step-limit',
    pc: vm.pc,
    executed,
    halted: vm.halted,
    stackDepth: vm.stack.length,
  };
}

// runs built-in VM invariant diagnostics (for /doctor & subsystem smoke tests)
function runVmSelfCheck() {
  const vm = new WorkflowVM({ double: (n) => Number(n) * 2 });
  const asm = [
    'PUSH 10',
    'PUSH 11',
    'ADD',
    'CALL double',
    'EMIT "computed"',
    'HALT',
  ].join('\n');
  const code = optimizeBytecode(assemble(asm));
  const check = verifyBytecode(code, { handlers: vm.handlers });
  const out = vm.run(code);
  const packed = serializeProgram(code, { check: 'self' });
  const restored = deserializeProgram(packed);
  return {
    ok: check.ok && out.stack[0] === 42 && out.events[0] === 'computed' && restored.bytecode.length === code.length,
    cycles: out.cycles,
    checksum: restored.checksum,
    maxStackDepth: check.maxStackDepth,
  };
}

// partitions a bytecode array into basic blocks with predecessor/successor edges for CFG analysis
function buildControlFlowBlocks(bytecode) {
  if (!Array.isArray(bytecode) || !bytecode.length) return [];
  const leaders = new Set([0]);
  const branchOps = new Set([OP.JUMP, OP.JUMP_IF_ERR, OP.JUMP_IF_FALSE, OP.JUMP_IF_TRUE, OP.LOOP_NEXT]);
  for (let i = 0; i < bytecode.length; i++) {
    const ins = bytecode[i];
    if (!ins || typeof ins !== 'object') continue;
    if (branchOps.has(ins.op) && Number.isInteger(ins.target)) {
      if (ins.target >= 0 && ins.target < bytecode.length) leaders.add(ins.target);
      if (i + 1 < bytecode.length) leaders.add(i + 1);
    } else if (ins.op === OP.TRY_BEGIN && Number.isInteger(ins.catchTarget)) {
      if (ins.catchTarget >= 0 && ins.catchTarget < bytecode.length) leaders.add(ins.catchTarget);
      if (i + 1 < bytecode.length) leaders.add(i + 1);
    } else if ((ins.op === OP.HALT || ins.op === OP.THROW) && i + 1 < bytecode.length) {
      leaders.add(i + 1);
    }
  }
  const sorted = Array.from(leaders).sort((a, b) => a - b);
  const blockByStart = new Map();
  const blocks = [];
  for (let bi = 0; bi < sorted.length; bi++) {
    const start = sorted[bi];
    const end = bi + 1 < sorted.length ? sorted[bi + 1] - 1 : bytecode.length - 1;
    const block = { id: `B${bi}`, start, end, length: end - start + 1, preds: [], succs: [] };
    blocks.push(block);
    blockByStart.set(start, block);
  }
  // wire predecessor and successor CFG edges between basic blocks cleanly
  for (let bi = 0; bi < blocks.length; bi++) {
    const blk = blocks[bi];
    const tail = bytecode[blk.end];
    const addEdge = (targetPc) => {
      const targetBlk = blockByStart.get(targetPc);
      if (!targetBlk) return;
      if (!blk.succs.includes(targetBlk.id)) blk.succs.push(targetBlk.id);
      if (!targetBlk.preds.includes(blk.id)) targetBlk.preds.push(blk.id);
    };
    if (!tail) continue;
    if (tail.op === OP.JUMP) {
      addEdge(tail.target);
    } else if (branchOps.has(tail.op)) {
      addEdge(tail.target);
      if (blk.end + 1 < bytecode.length) addEdge(blk.end + 1);
    } else if (tail.op === OP.TRY_BEGIN) {
      addEdge(tail.catchTarget);
      if (blk.end + 1 < bytecode.length) addEdge(blk.end + 1);
    } else if (tail.op !== OP.HALT && tail.op !== OP.THROW) {
      if (blk.end + 1 < bytecode.length) addEdge(blk.end + 1);
    }
  }
  return blocks;
}

// convenience helper invoked by agent.js when registering workflows to validate + summarize compiled plan bytecode
function compileAndVerifyWorkflow(plan, handlers = {}) {
  const rawBytecode = compileWorkflowPlan(plan);
  const bytecode = optimizeBytecode(rawBytecode);
  const verification = verifyBytecode(bytecode, { handlers });
  const cfgBlocks = buildControlFlowBlocks(bytecode);
  return {
    bytecode,
    checksum: computeBytecodeChecksum(bytecode),
    verification,
    cfgBlocks,
    listing: disassemble(bytecode),
    instructionCount: bytecode.length,
  };
}

module.exports = {
  OP,
  OP_NAMES,
  WorkflowVM,
  verifyBytecode,
  optimizeBytecode,
  buildControlFlowBlocks,
  assemble,
  disassemble,
  computeBytecodeChecksum,
  serializeProgram,
  deserializeProgram,
  compilePipelineDsl,
  stepDebuggerSession,
  runVmSelfCheck,
  compileWorkflowPlan,
  compileAndVerifyWorkflow,
};
