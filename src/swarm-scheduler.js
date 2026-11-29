'use strict';

// brute-force task DAG + worktree lock + 3-way merge + compiler consensus engine
// if two swarm workers touch the same file at once git index.lock explodes, so keep every lock check intact
const fs = require('node:fs');
const path = require('node:path');

// status enum — never accept random junk strings from flaky model JSON
const VALID_TASK_STATUSES = new Set(['pending', 'ready', 'running', 'done', 'failed', 'blocked', 'canceled']);

// normalize raw planner tasks into a deterministic dependency map
function normalizeTaskGraph(rawTasks = []) {
  const nodes = new Map();
  const warnings = [];
  // walk every raw task object and coerce missing fields safely
  for (let i = 0; i < rawTasks.length; i++) {
    const raw = rawTasks[i] || {};
    const id = String(raw.id || `task-${i + 1}`).trim();
    if (!id) continue;
    // clamp status and array fields so bad model output can't crash downstream loops
    const status = VALID_TASK_STATUSES.has(raw.status) ? raw.status : 'pending';
    const deps = Array.isArray(raw.deps) ? raw.deps.map((d) => String(d).trim()).filter(Boolean) : [];
    const files = Array.isArray(raw.files) ? raw.files.map((f) => String(f).trim()).filter(Boolean) : [];
    const weight = Math.max(1, Number(raw.weight) || 1);
    // store normalized task descriptor in lookup map
    nodes.set(id, {
      id,
      title: String(raw.title || id), // fallback to id if planner skipped title
      kind: String(raw.kind || 'code'),
      status,
      deps, // upstream task ids
      files,
      weight,
      priority: Number(raw.priority) || 0, // higher runs earlier in wave
      retries: Math.max(0, Number(raw.retries) || 0),
      maxRetries: Math.max(1, Number(raw.maxRetries) || 3),
      result: raw.result || null, // last run payload
      error: raw.error || null,
    });
  }

  // scrub self-deps and missing dep pointers so topo sort never hangs forever
  for (const node of nodes.values()) {
    const validDeps = [];
    for (const depId of node.deps) {
      // self-loop is always garbage from a confused planner
      if (depId === node.id) {
        warnings.push({ type: 'self-dependency', taskId: node.id });
      } else if (!nodes.has(depId)) {
        // missing target task — log warning and drop edge
        warnings.push({ type: 'missing-dependency', taskId: node.id, missingDep: depId });
      } else {
        validDeps.push(depId);
      }
    }
    // overwrite dep array with sanitized edges
    node.deps = validDeps;
  }

  return { nodes, warnings };
}

// 3-color DFS cycle hunter — catches A->B->A deadlocks before spawning 8 worker processes
function detectTaskCycles(nodes) {
  const color = new Map(); // 0=unseen, 1=active, 2=done
  const stack = [];
  const cycles = [];

  // recursive DFS visit tracking active call stack for cycle trace extraction
  function visit(id) {
    color.set(id, 1);
    stack.push(id);
    const node = nodes.get(id);
    // walk upstream dependencies
    const deps = node ? node.deps : [];
    for (const depId of deps) {
      const c = color.get(depId) || 0;
      if (c === 1) {
        // back-edge hit — slice exact cycle loop off stack
        const idx = stack.indexOf(depId);
        cycles.push(stack.slice(idx).concat(depId));
      } else if (c === 0) {
        visit(depId);
      }
    }
    // pop node and mark completely explored
    stack.pop();
    color.set(id, 2);
  }

  // kick off DFS from every unvisited node
  for (const id of nodes.keys()) {
    if ((color.get(id) || 0) === 0) visit(id);
  }
  return cycles;
}

// topological wave peeler — groups zero-dep tasks into concurrent execution waves
function computeExecutionWaves(rawTasks = []) {
  const { nodes, warnings } = normalizeTaskGraph(rawTasks);
  const cycles = detectTaskCycles(nodes);
  if (cycles.length > 0) {
    return { ok: false, cycles, warnings, waves: [], order: [] };
  }

  // track unscheduled vs completed task ids
  const remaining = new Set(nodes.keys());
  const completed = new Set();
  const waves = [];
  const order = [];

  // peel one parallel wave per loop iteration
  while (remaining.size > 0) {
    const wave = [];
    for (const id of remaining) {
      const node = nodes.get(id);
      if (node.deps.every((d) => completed.has(d))) wave.push(node);
    }
    // bail out if somehow stuck without a detected cycle
    if (wave.length === 0) {
      return { ok: false, cycles: [], warnings, waves, order, stalled: Array.from(remaining) };
    }
    // run heavy/high-priority tasks first inside the wave
    wave.sort((a, b) => b.priority - a.priority || b.weight - a.weight || a.id.localeCompare(b.id));
    waves.push(wave);
    // retire completed wave tasks before next wave scan
    for (const item of wave) {
      remaining.delete(item.id);
      completed.add(item.id);
      order.push(item.id);
    }
  }

  // return complete wave execution plan
  return { ok: true, cycles: [], warnings, waves, order };
}

// longest weighted critical path through DAG so we know actual bottleneck chain
function computeCriticalPath(rawTasks = []) {
  const waveInfo = computeExecutionWaves(rawTasks);
  if (!waveInfo.ok) return { ok: false, totalWeight: 0, path: [], cycles: waveInfo.cycles };
  const { nodes } = normalizeTaskGraph(rawTasks);
  // DP distance + predecessor tables
  const dist = new Map();
  const prev = new Map();

  // relax edges in topological order
  for (const id of waveInfo.order) {
    const node = nodes.get(id);
    let bestDepWeight = 0;
    let bestDepId = null;
    // pick heaviest upstream dep chain feeding this task
    for (const depId of node.deps) {
      const d = dist.get(depId) || 0;
      if (d > bestDepWeight) {
        bestDepWeight = d;
        bestDepId = depId;
      }
    }
    // save cumulative weight and winning predecessor
    dist.set(id, bestDepWeight + node.weight);
    prev.set(id, bestDepId);
  }

  // locate sink node with max cumulative weight
  let endId = null;
  let maxWeight = -1;
  for (const [id, total] of dist.entries()) {
    if (total > maxWeight) {
      maxWeight = total;
      endId = id;
    }
  }

  // walk backward along prev pointers to reconstruct critical path
  const critical = [];
  let cur = endId;
  while (cur) {
    critical.unshift(cur);
    cur = prev.get(cur);
  }
  return { ok: true, totalWeight: Math.max(0, maxWeight), path: critical, waveCount: waveInfo.waves.length };
}

// catch two tasks in the same parallel wave trying to mutate the exact same file
function detectWaveFileCollisions(waves = []) {
  const collisions = [];
  for (let wIdx = 0; wIdx < waves.length; wIdx++) {
    const wave = waves[wIdx] || [];
    const ownerByFile = new Map();
    // scan every declared file target per task
    for (const task of wave) {
      for (const file of task.files || []) {
        const norm = path.normalize(file);
        // same normalized path in same wave = guaranteed git lock crash
        if (ownerByFile.has(norm)) {
          collisions.push({ wave: wIdx + 1, file: norm, tasks: [ownerByFile.get(norm), task.id] });
        } else {
          ownerByFile.set(norm, task.id);
        }
      }
    }
  }
  // return collision descriptors for serializer
  return collisions;
}

// split colliding tasks into sequential sub-waves so parallel worktrees never stomp each other
function serializeCollidingWaves(rawTasks = []) {
  const plan = computeExecutionWaves(rawTasks);
  if (!plan.ok) return plan;
  const safeWaves = [];

  // greedy bin-pack each wave into non-overlapping file sets
  for (const wave of plan.waves) {
    const subWaves = [];
    for (const task of wave) {
      const taskFiles = new Set((task.files || []).map((f) => path.normalize(f)));
      let placed = false;
      // check existing sub-waves for file overlap
      for (const sub of subWaves) {
        let overlaps = false;
        for (const existing of sub) {
          // check if any existing file in sub-wave touches current task files
          for (const ef of existing.files || []) {
            if (taskFiles.has(path.normalize(ef))) {
              overlaps = true;
              break;
            }
          }
          // bail early once overlap proven
          if (overlaps) break;
        }
        // drop task into first conflict-free sub-wave
        if (!overlaps) {
          sub.push(task);
          placed = true;
          break;
        }
      }
      if (!placed) subWaves.push([task]);
    }
    // flatten sub-waves back into safe global wave list
    for (const sub of subWaves) safeWaves.push(sub);
  }

  return { ok: true, waves: safeWaves, order: safeWaves.flat().map((t) => t.id), collisionsRemaining: detectWaveFileCollisions(safeWaves).length };
}

// brute-force 3-way line merge for parallel worktree outputs
function mergeThreeWayText(baseText, oursText, theirsText) {
  const base = String(baseText || '').split('\n');
  const ours = String(oursText || '').split('\n');
  const theirs = String(theirsText || '').split('\n');

  // fast short-circuits when only one branch modified the file
  if (oursText === baseText) return { ok: true, merged: theirsText, conflicts: 0 };
  if (theirsText === baseText) return { ok: true, merged: oursText, conflicts: 0 };
  if (oursText === theirsText) return { ok: true, merged: oursText, conflicts: 0 };

  // walk line indices emitting conflict markers only when both sides diverged differently
  const maxLen = Math.max(base.length, ours.length, theirs.length);
  const out = [];
  let conflicts = 0;
  for (let i = 0; i < maxLen; i++) {
    const b = i < base.length ? base[i] : null;
    const o = i < ours.length ? ours[i] : null;
    const t = i < theirs.length ? theirs[i] : null;
    // check agreement / one-sided edit cases first
    if (o === t) {
      if (o !== null) out.push(o);
    } else if (o === b) {
      if (t !== null) out.push(t);
    } else if (t === b) {
      if (o !== null) out.push(o);
    } else {
      // real conflict — emit standard git markers so caller can auto-repair or escalate
      conflicts++;
      out.push('<<<<<<< OURS');
      if (o !== null) out.push(o);
      out.push('=======');
      if (t !== null) out.push(t);
      out.push('>>>>>>> THEIRS');
    }
  }

  // return merged buffer and conflict count
  return { ok: conflicts === 0, conflicts, merged: out.join('\n') };
}

// debate-free compiler consensus: zero LLM chatter, pure exit codes + error counts + diff footprint
function arbitrateCandidateBranches(candidates = []) {
  const scored = candidates.map((c, idx) => {
    const compileOk = c.compileExit === 0 ? 1 : 0;
    const testOk = c.testExit === 0 ? 1 : 0;
    const lintOk = c.lintExit === 0 ? 1 : 0;
    // penalize errors, bloated diffs, and slow builds
    const errors = Math.max(0, Number(c.errorCount) || 0);
    const linesChanged = Math.max(0, Number(c.linesChanged) || 0);
    const durationMs = Math.max(1, Number(c.durationMs) || 1);
    const score = (compileOk * 1000) + (testOk * 2000) + (lintOk * 500) - (errors * 100) - (linesChanged * 0.05) - (durationMs * 0.001);
    // build ranked candidate summary
    return {
      index: idx,
      id: c.id || `branch-${idx + 1}`,
      passed: compileOk === 1 && testOk === 1 && lintOk === 1 && errors === 0,
      score: Number(score.toFixed(3)),
      candidate: c,
    };
  });

  // highest compiler+test score wins unconditionally
  scored.sort((a, b) => b.score - a.score);
  return { winner: scored[0] || null, ranked: scored };
}

// worker lease scheduler with file locks + heartbeat reaping
class SwarmScheduler {
  // cap concurrency so 50 workers don't melt disk I/O
  constructor(maxConcurrency = 8) {
    this.maxConcurrency = Math.max(1, Math.floor(Number(maxConcurrency) || 8));
    this.tasks = new Map();
    this.activeWorkers = new Map();
    this.history = [];
  }

  // load normalized task DAG into scheduler memory
  loadTasks(rawTasks = []) {
    const { nodes, warnings } = normalizeTaskGraph(rawTasks);
    this.tasks = nodes;
    return { loaded: this.tasks.size, warnings };
  }

  // pick highest priority pending tasks whose deps are done and files aren't locked
  nextRunnable() {
    const slots = Math.max(0, this.maxConcurrency - this.activeWorkers.size);
    if (slots === 0) return [];
    const runnable = [];
    // build active file-lock set once per dispatch tick
    const activeFiles = new Set();
    for (const worker of this.activeWorkers.values()) {
      for (const f of worker.files || []) activeFiles.add(path.normalize(f));
    }
    // scan pending tasks for ready candidates
    for (const task of this.tasks.values()) {
      if (task.status !== 'pending') continue;
      const depsDone = task.deps.every((d) => {
        const depTask = this.tasks.get(d);
        return depTask && depTask.status === 'done';
      });
      if (!depsDone) continue;
      // skip if another active worker holds a lock on any target file
      const hasFileLock = (task.files || []).some((f) => activeFiles.has(path.normalize(f)));
      if (!hasFileLock) runnable.push(task);
    }
    // sort ready tasks by priority then weight
    runnable.sort((a, b) => b.priority - a.priority || b.weight - a.weight);
    return runnable.slice(0, slots);
  }

  // claim a pending task for a worker and record lease timestamp
  claimTask(taskId, workerId) {
    const task = this.tasks.get(taskId);
    if (!task || task.status !== 'pending') return false;
    task.status = 'running';
    // register active worker lease
    this.activeWorkers.set(workerId, {
      workerId,
      taskId, // track active task id
      files: task.files || [],
      startedAt: Date.now(),
      lastHeartbeat: Date.now(),
    });
    // log claim transition for post-mortem replay
    this.history.push({ ts: Date.now(), event: 'claim', taskId, workerId });
    return true;
  }

  // refresh worker heartbeat so watchdog doesn't reap active builds
  heartbeat(workerId) {
    const w = this.activeWorkers.get(workerId);
    if (!w) return false;
    w.lastHeartbeat = Date.now();
    return true;
  }

  // mark task done or requeue for retry if retries remain
  completeTask(taskId, workerId, ok, payload = {}) {
    const task = this.tasks.get(taskId);
    this.activeWorkers.delete(workerId);
    if (!task) return false;
    if (ok) {
      // success path: freeze task as done
      task.status = 'done';
      task.result = payload;
      this.history.push({ ts: Date.now(), event: 'done', taskId, workerId });
    } else {
      // failure path: bump retry counter or fail permanently
      task.retries++;
      task.error = payload.error || 'failed';
      task.status = task.retries < task.maxRetries ? 'pending' : 'failed';
      this.history.push({ ts: Date.now(), event: task.status === 'pending' ? 'retry' : 'fail', taskId, workerId });
    }
    return true;
  }

  // evict dead/hung workers whose heartbeat expired
  reapStaleWorkers(staleMs = 30000) {
    const now = Date.now();
    const reaped = [];
    // iterate active leases and fail any silent zombie worker
    for (const [workerId, info] of this.activeWorkers.entries()) {
      if (now - info.lastHeartbeat > staleMs) {
        this.completeTask(info.taskId, workerId, false, { error: 'worker-heartbeat-timeout' });
        reaped.push(workerId);
      }
    }
    // return evicted worker ids
    return reaped;
  }

  // compact queue counters for cockpit HUD
  snapshot() {
    const counts = { pending: 0, running: 0, done: 0, failed: 0, blocked: 0 };
    for (const t of this.tasks.values()) {
      counts[t.status] = (counts[t.status] || 0) + 1;
    }
    return { total: this.tasks.size, activeWorkers: this.activeWorkers.size, maxConcurrency: this.maxConcurrency, counts, historyCount: this.history.length };
  }
}

// manage isolated git worktree lease slots so 8 parallel writers never fight over .git/index.lock
class WorktreeLeasePool {
  constructor(baseDir, maxSlots = 8) {
    this.baseDir = baseDir;
    this.maxSlots = Math.max(1, Math.floor(Number(maxSlots) || 8));
    this.leases = new Map();
    this.waitQueue = [];
  }

  // acquire a named worktree slot or push caller into FIFO queue
  acquire(ownerId, branchName = '') {
    if (this.leases.has(ownerId)) {
      return { ok: true, slot: this.leases.get(ownerId), reused: true };
    }
    if (this.leases.size >= this.maxSlots) {
      this.waitQueue.push({ ownerId, branchName, queuedAt: Date.now() });
      return { ok: false, queued: true, position: this.waitQueue.length };
    }
    // grab lowest free slot index so paths stay predictable
    const usedNums = new Set(Array.from(this.leases.values()).map((l) => l.slotNumber));
    let slotNumber = 1;
    while (usedNums.has(slotNumber)) slotNumber++;
    // build deterministic slot lease object
    const lease = {
      ownerId,
      slotNumber,
      branchName: branchName || `hhr-wt-${slotNumber}`, // fallback branch name
      dir: path.join(this.baseDir, `wt-${slotNumber}`),
      acquiredAt: Date.now(),
    };
    this.leases.set(ownerId, lease);
    return { ok: true, slot: lease, reused: false };
  }

  // release slot and immediately promote next waiting owner if queue isn't empty
  release(ownerId) {
    const existed = this.leases.delete(ownerId);
    if (!existed) return { released: false, promoted: null };
    // pop oldest waiting owner when a slot opens up
    if (this.waitQueue.length > 0) {
      const next = this.waitQueue.shift();
      const promo = this.acquire(next.ownerId, next.branchName);
      return { released: true, promoted: promo.ok ? promo.slot : null };
    }
    return { released: true, promoted: null };
  }

  // return sorted active leases for cockpit HUD
  listActive() {
    return Array.from(this.leases.values()).sort((a, b) => a.slotNumber - b.slotNumber);
  }
}

// append-only checkpoint journal so crashed overnight runs resume instead of starting over
class TaskCheckpointJournal {
  constructor(journalPath) {
    this.journalPath = journalPath;
    this.events = [];
  }

  // append single JSONL row to disk synchronously so crashes don't lose state
  append(event) {
    const row = {
      ts: Date.now(),
      type: String(event.type || 'step'),
      taskId: String(event.taskId || ''),
      status: String(event.status || ''),
      detail: event.detail ? String(event.detail) : '',
    };
    this.events.push(row);
    // flush line immediately if path configured
    if (this.journalPath) {
      try {
        fs.mkdirSync(path.dirname(this.journalPath), { recursive: true });
        fs.appendFileSync(this.journalPath, JSON.stringify(row) + '\n', 'utf8');
      } catch (_) {}
    }
    return row;
  }

  // replay journal from disk skipping corrupt partial trailing lines
  replay() {
    const statusByTask = new Map();
    if (!this.journalPath || !fs.existsSync(this.journalPath)) return statusByTask;
    const raw = fs.readFileSync(this.journalPath, 'utf8');
    // parse each line independently so one mangled crash row doesn't break recovery
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      // salvage valid task checkpoints and skip truncated crash tail
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && parsed.taskId && parsed.status) statusByTask.set(parsed.taskId, parsed.status);
      } catch (_) {}
    }
    // return latest replayed status map
    return statusByTask;
  }
}

// slice minimal upstream subgraph needed to build one specific target task
function computeSubgraphForTarget(rawTasks = [], targetTaskId) {
  const { nodes } = normalizeTaskGraph(rawTasks);
  if (!nodes.has(targetTaskId)) return [];
  const needed = new Set();
  const stack = [targetTaskId];

  // backward DFS over dependency edges
  while (stack.length > 0) {
    const curId = stack.pop();
    if (needed.has(curId)) continue;
    needed.add(curId);
    // queue every upstream dep not yet visited
    const node = nodes.get(curId);
    if (!node) continue;
    for (const depId of node.deps) {
      if (!needed.has(depId)) stack.push(depId);
    }
  }
  // return closed subgraph nodes
  return Array.from(needed).map((id) => nodes.get(id));
}

// greedy LPT bin-packing wall-clock estimator per wave
function estimateWaveWallClockMs(waves = [], concurrency = 4, msPerUnitWeight = 1500) {
  const cap = Math.max(1, Math.floor(Number(concurrency) || 4));
  let totalMs = 0;
  const breakdown = [];

  // pack each wave onto worker lanes taking longest-task-first
  for (let i = 0; i < waves.length; i++) {
    const wave = waves[i] || [];
    if (wave.length === 0) continue;
    const laneLoads = new Array(Math.min(cap, wave.length)).fill(0);
    const sorted = wave.slice().sort((a, b) => (b.weight || 1) - (a.weight || 1));
    // drop each task onto least-loaded worker lane
    for (const task of sorted) {
      let minIdx = 0;
      for (let k = 1; k < laneLoads.length; k++) {
        if (laneLoads[k] < laneLoads[minIdx]) minIdx = k;
      }
      laneLoads[minIdx] += Math.max(1, Number(task.weight) || 1) * msPerUnitWeight;
    }
    // wave finishes when slowest worker lane finishes
    const waveMs = Math.max(...laneLoads);
    totalMs += waveMs;
    breakdown.push({ wave: i + 1, tasks: wave.length, waveMs });
  }
  return { totalMs, breakdown };
}

// split oversized waves so 50 tasks don't spike file descriptors all at once
function rebalanceHeavyWaves(waves = [], maxTasksPerWave = 6) {
  const cap = Math.max(1, Math.floor(Number(maxTasksPerWave) || 6));
  const out = [];
  for (const wave of waves) {
    if (!Array.isArray(wave) || wave.length === 0) continue;
    if (wave.length <= cap) {
      out.push(wave.slice());
      continue;
    }
    // slice giant wave into bounded sub-batches
    for (let i = 0; i < wave.length; i += cap) {
      out.push(wave.slice(i, i + cap));
    }
  }
  return out;
}

// ASCII/Unicode wave tree printer for CLI and cockpit preview
function formatWaveScheduleAscii(waves = [], options = {}) {
  const ascii = Boolean(options.ascii || process.env.HHR_ASCII === '1');
  const bullet = ascii ? '*' : '●';
  const lines = [];
  if (waves.length === 0) return '(empty schedule)';

  // print each wave header and its tasks with deps/files
  for (let i = 0; i < waves.length; i++) {
    const wave = waves[i] || [];
    lines.push(`Wave ${i + 1} (${wave.length} task${wave.length === 1 ? '' : 's'})`);
    // render indented task lines inside wave
    for (const task of wave) {
      const deps = task.deps && task.deps.length ? ` <- [${task.deps.join(', ')}]` : '';
      const files = task.files && task.files.length ? ` (${task.files.join(', ')})` : '';
      lines.push(`  ${bullet} ${task.id}: ${task.title}${files}${deps}`);
    }
  }
  // join ASCII wave tree
  return lines.join('\n');
}

// deterministic in-memory stress simulation of SwarmScheduler with transient retries
function simulateSwarmExecution(rawTasks = [], maxConcurrency = 4, failOnceIds = []) {
  const failOnce = new Set(failOnceIds);
  const scheduler = new SwarmScheduler(maxConcurrency);
  scheduler.loadTasks(rawTasks);
  let ticks = 0;
  const maxTicks = Math.max(50, rawTasks.length * 10);

  // step simulated ticks until all tasks complete or hit deadlock cap
  while (ticks < maxTicks) {
    ticks++;
    const batch = scheduler.nextRunnable();
    if (batch.length === 0 && scheduler.activeWorkers.size === 0) break;
    // claim every runnable task in this tick
    for (let i = 0; i < batch.length; i++) {
      scheduler.claimTask(batch[i].id, `sim-worker-${ticks}-${i}`);
    }
    // resolve active leases and trigger transient failures once
    for (const lease of Array.from(scheduler.activeWorkers.values())) {
      const shouldFail = failOnce.has(lease.taskId);
      if (shouldFail) failOnce.delete(lease.taskId);
      scheduler.completeTask(lease.taskId, lease.workerId, !shouldFail, shouldFail ? { error: 'simulated-transient-fail' } : { ok: true });
    }
  }

  // summarize simulated outcome
  const snap = scheduler.snapshot();
  return { ticks, completed: snap.counts.done === snap.total, snapshot: snap, history: scheduler.history };
}

// compute parallel speedup vs sequential execution from critical path
function buildSwarmTelemetryReport(rawTasks = [], concurrency = 4) {
  const safe = serializeCollidingWaves(rawTasks);
  if (!safe.ok) return { ok: false, cycles: safe.cycles || [], stalled: safe.stalled || [] };
  const crit = computeCriticalPath(rawTasks);
  const seqWeight = rawTasks.reduce((sum, t) => sum + Math.max(1, Number(t && t.weight) || 1), 0);
  // estimate wall clock and speedup ratio
  const est = estimateWaveWallClockMs(safe.waves, concurrency);
  const speedup = crit.totalWeight > 0 ? Number((seqWeight / crit.totalWeight).toFixed(2)) : 1;
  return {
    ok: true,
    taskCount: rawTasks.length,
    waveCount: safe.waves.length, // total serialized waves
    criticalPath: crit.path,
    criticalWeight: crit.totalWeight,
    sequentialWeight: seqWeight, // single-threaded cost
    theoreticalSpeedup: speedup,
    estimatedWallClockMs: est.totalMs,
  };
}

// partition tasks across LAN worker nodes weighted by CPU cores
function shardTasksAcrossLanNodes(rawTasks = [], lanNodes = []) {
  if (!Array.isArray(lanNodes) || lanNodes.length === 0) {
    return { ok: false, reason: 'no-lan-nodes', assignments: [] };
  }
  const safe = serializeCollidingWaves(rawTasks);
  if (!safe.ok) return { ok: false, reason: 'invalid-dag', cycles: safe.cycles || [] };
  // initialize per-node buckets with current load counter
  const buckets = lanNodes.map((n, idx) => ({
    nodeId: String(n.id || `node-${idx + 1}`),
    host: String(n.host || '127.0.0.1'),
    cores: Math.max(1, Number(n.cores) || 4),
    load: 0,
    tasks: [],
  }));
  // assign tasks wave-by-wave to node with lowest load/cores ratio
  for (const wave of safe.waves) {
    for (const task of wave) {
      let best = buckets[0];
      // scan LAN nodes for lowest normalized load
      for (let i = 1; i < buckets.length; i++) {
        if ((buckets[i].load / buckets[i].cores) < (best.load / best.cores)) best = buckets[i];
      }
      best.tasks.push(task.id);
      best.load += Math.max(1, Number(task.weight) || 1);
    }
  }
  // return balanced LAN assignment plan
  return { ok: true, assignments: buckets };
}

// detect fan-in / fan-out bottlenecks inside the task DAG
function analyzeDagTopologyMetrics(rawTasks = []) {
  const { nodes } = normalizeTaskGraph(rawTasks);
  const outDegree = new Map();
  for (const id of nodes.keys()) outDegree.set(id, 0);
  // count how many downstream tasks wait on each upstream task
  for (const node of nodes.values()) {
    for (const depId of node.deps) {
      outDegree.set(depId, (outDegree.get(depId) || 0) + 1);
    }
  }
  // locate roots, sinks, and highest fan-out choke point
  const roots = [];
  const sinks = [];
  let maxFanOut = { id: null, count: 0 };
  // classify root nodes, sink nodes, and bottleneck fan-out node
  for (const [id, node] of nodes.entries()) {
    const out = outDegree.get(id) || 0;
    if (node.deps.length === 0) roots.push(id);
    if (out === 0) sinks.push(id);
    if (out > maxFanOut.count) maxFanOut = { id, count: out };
  }
  return { nodeCount: nodes.size, roots, sinks, maxFanOut };
}

// generate a minimal synthetic stress DAG for 50-agent scheduler verification
function generateSyntheticStressDag(taskCount = 50) {
  const tasks = [];
  const count = Math.max(1, Math.floor(Number(taskCount) || 50));
  for (let i = 1; i <= count; i++) {
    const deps = [];
    // wire fan-in dependencies every 5 tasks so waves actually chain
    if (i > 5 && i % 5 === 0) deps.push(`t-${i - 1}`, `t-${i - 2}`);
    else if (i > 10) deps.push(`t-${i - 5}`);
    // assign modulo file paths so collision serialization actually triggers
    tasks.push({
      id: `t-${i}`,
      title: `Stress unit ${i}`, // synthetic label
      deps,
      files: [`src/mod-${(i % 12) + 1}.js`],
      weight: (i % 4) + 1,
      priority: i % 3, // mix priorities across waves
    });
  }
  return tasks;
}

// export every scheduler, merger, simulator, and DAG analyzer cleanly
module.exports = {
  VALID_TASK_STATUSES,
  normalizeTaskGraph,
  detectTaskCycles, // 3-color cycle detector
  computeExecutionWaves,
  computeCriticalPath,
  detectWaveFileCollisions,
  serializeCollidingWaves, // anti-conflict wave splitter
  mergeThreeWayText,
  arbitrateCandidateBranches,
  SwarmScheduler,
  WorktreeLeasePool, // isolated git worktree slots
  TaskCheckpointJournal,
  computeSubgraphForTarget,
  estimateWaveWallClockMs,
  rebalanceHeavyWaves, // cap huge waves
  formatWaveScheduleAscii,
  simulateSwarmExecution,
  buildSwarmTelemetryReport,
  shardTasksAcrossLanNodes, // LAN multi-machine sharding
  analyzeDagTopologyMetrics,
  generateSyntheticStressDag,
};

// priority aging prevents low-priority background refactors from starving forever behind hot tasks
class PriorityAgingQueue {
  constructor(agingStepMs = 15000) {
    this.agingStepMs = Math.max(1000, Number(agingStepMs) || 15000);
    this.items = new Map();
  }

  // enqueue task with base priority and enqueue timestamp
  push(taskId, basePriority = 0, payload = null) {
    this.items.set(taskId, {
      taskId,
      basePriority: Number(basePriority) || 0,
      enqueuedAt: Date.now(),
      payload,
    });
  }

  // compute live effective priority including wait-time aging bonus
  effectivePriority(item, now = Date.now()) {
    const waited = Math.max(0, now - item.enqueuedAt);
    const bonus = Math.floor(waited / this.agingStepMs);
    return item.basePriority + bonus;
  }

  // pop highest effective-priority task off the queue
  popBest(now = Date.now()) {
    if (this.items.size === 0) return null;
    let winner = null;
    let bestScore = -Infinity;
    // linear scan beats fragile heap corruption under dynamic aging
    for (const item of this.items.values()) {
      const score = this.effectivePriority(item, now);
      if (score > bestScore) {
        bestScore = score;
        winner = item;
      }
    }
    // drain winning entry and attach its boosted priority
    if (winner) this.items.delete(winner.taskId);
    return winner ? { ...winner, effectivePriority: bestScore } : null;
  }

  // return sorted snapshot without draining items
  peekAll(now = Date.now()) {
    return Array.from(this.items.values())
      .map((item) => ({ ...item, effectivePriority: this.effectivePriority(item, now) }))
      .sort((a, b) => b.effectivePriority - a.effectivePriority);
  }
}

// track token + wall-clock + retry budgets across a multi-agent swarm run
class SwarmBudgetController {
  constructor(limits = {}) {
    this.maxTokens = Math.max(1000, Number(limits.maxTokens) || 250000);
    this.maxWallMs = Math.max(5000, Number(limits.maxWallMs) || 3600000);
    this.maxFailures = Math.max(1, Number(limits.maxFailures) || 25);
    // mutable runtime counters
    this.startedAt = Date.now();
    this.tokensUsed = 0;
    this.failures = 0;
    this.tasksDone = 0;
  }

  // add turn telemetry and check if any hard budget tripped
  recordTurn(tokens = 0, ok = true) {
    this.tokensUsed += Math.max(0, Number(tokens) || 0);
    if (ok) this.tasksDone++;
    else this.failures++;
    return this.status();
  }

  // compute remaining budget headroom and trip reason if exhausted
  status(now = Date.now()) {
    const elapsedMs = Math.max(0, now - this.startedAt);
    let reason = null;
    if (this.tokensUsed >= this.maxTokens) reason = 'token-budget-exhausted';
    else if (elapsedMs >= this.maxWallMs) reason = 'wall-clock-budget-exhausted';
    else if (this.failures >= this.maxFailures) reason = 'failure-cap-exhausted';
    // return complete budget snapshot
    return {
      exhausted: Boolean(reason),
      reason, // null when still inside budget
      tokensUsed: this.tokensUsed,
      tokensRemaining: Math.max(0, this.maxTokens - this.tokensUsed),
      elapsedMs,
      failures: this.failures,
      tasksDone: this.tasksDone,
    };
  }
}

// detect cascading downstream failure blast radius when an upstream task permanently fails
function propagateFailureCascade(rawTasks = [], failedTaskId) {
  const { nodes } = normalizeTaskGraph(rawTasks);
  if (!nodes.has(failedTaskId)) return { failed: failedTaskId, blocked: [] };
  const blocked = new Set();
  const queue = [failedTaskId];

  // forward BFS from failed task to every transitive dependent
  while (queue.length > 0) {
    const cur = queue.shift();
    for (const [id, node] of nodes.entries()) {
      if (id === failedTaskId || blocked.has(id)) continue;
      // if this node depends on the failed/blocked node, block it too
      if (node.deps.includes(cur)) {
        blocked.add(id);
        queue.push(id);
      }
    }
  }
  return { failed: failedTaskId, blocked: Array.from(blocked) };
}

// merge multiple non-conflicting worktree diffs in deterministic task order
function mergeWorktreePatchSet(baseFiles = {}, patches = []) {
  const resultFiles = { ...baseFiles };
  const mergedTasks = [];
  const conflicts = [];

  // apply each worker patch via 3-way merge against shared base snapshot
  for (const patch of patches) {
    const file = String(patch.file || '');
    if (!file) continue;
    const baseText = baseFiles[file] !== undefined ? baseFiles[file] : '';
    const oursText = resultFiles[file] !== undefined ? resultFiles[file] : '';
    const theirsText = String(patch.content || '');
    // run 3-way line merge
    const merged = mergeThreeWayText(baseText, oursText, theirsText);
    if (merged.ok) {
      resultFiles[file] = merged.merged;
      mergedTasks.push({ taskId: patch.taskId || '', file });
    } else {
      // conflict spotted — save preview so caller can escalate or re-merge
      conflicts.push({ taskId: patch.taskId || '', file, conflictCount: merged.conflicts, preview: merged.merged.slice(0, 200) });
    }
  }
  return { ok: conflicts.length === 0, mergedTasks, conflicts, files: resultFiles };
}

// serialize scheduler state to JSON for pause/resume across daemon restarts
function serializeSchedulerState(scheduler) {
  const tasks = [];
  for (const node of scheduler.tasks.values()) {
    tasks.push({ ...node });
  }
  // return pure JSON-safe snapshot
  return JSON.stringify({
    version: 1,
    savedAt: Date.now(),
    maxConcurrency: scheduler.maxConcurrency,
    tasks,
    history: scheduler.history.slice(-200),
  }, null, 2);
}

// hydrate scheduler back from serialized JSON resetting any crashed 'running' tasks to 'pending'
function restoreSchedulerState(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(String(jsonText || '{}'));
  } catch (err) {
    return { ok: false, error: err.message, scheduler: new SwarmScheduler(4) };
  }
  // spin up fresh scheduler with saved concurrency cap
  const sched = new SwarmScheduler(parsed.maxConcurrency || 8);
  const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks.map((t) => ({
    ...t,
    // reset mid-flight running tasks back to pending on crash recovery
    status: t.status === 'running' ? 'pending' : t.status,
  })) : [];
  sched.loadTasks(rawTasks);
  if (Array.isArray(parsed.history)) sched.history = parsed.history.slice();
  return { ok: true, scheduler: sched, restoredCount: sched.tasks.size };
}

// race N speculative candidate edits and pick the first zero-error green winner
function evaluateSpeculativeRace(candidates = []) {
  const report = arbitrateCandidateBranches(candidates);
  const greenOnly = report.ranked.filter((r) => r.passed);
  const fastestGreen = greenOnly.slice().sort((a, b) => (a.candidate.durationMs || 999999) - (b.candidate.durationMs || 999999))[0] || null;
  // prefer fastest fully-green candidate over partial failure
  return {
    hasGreenWinner: Boolean(fastestGreen),
    winner: fastestGreen || report.winner,
    greenCount: greenOnly.length,
    totalCandidates: candidates.length,
  };
}

// validate a natural-language / markdown PLAN checklist into executable SwarmScheduler tasks
function parseMarkdownChecklistToTasks(mdText) {
  const lines = String(mdText || '').split('\n');
  const tasks = [];
  const itemRe = /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/;
  let prevId = null;

  // walk checklist rows converting unchecked items into chained tasks
  for (let i = 0; i < lines.length; i++) {
    const m = itemRe.exec(lines[i]);
    if (!m) continue;
    const done = m[1].toLowerCase() === 'x';
    const title = m[2].trim();
    const id = `plan-${tasks.length + 1}`;
    // chain sequential items unless explicitly parallel
    const deps = prevId && !/\[parallel\]/i.test(title) ? [prevId] : [];
    tasks.push({
      id,
      title,
      status: done ? 'done' : 'pending', // checkbox state
      deps,
      files: [],
      weight: 2,
    });
    prevId = id;
  }
  // return extracted task DAG
  return tasks;
}

// wire new swarm classes and helpers onto module.exports
module.exports.PriorityAgingQueue = PriorityAgingQueue;
module.exports.SwarmBudgetController = SwarmBudgetController;
module.exports.propagateFailureCascade = propagateFailureCascade;
module.exports.mergeWorktreePatchSet = mergeWorktreePatchSet;
module.exports.serializeSchedulerState = serializeSchedulerState;
module.exports.restoreSchedulerState = restoreSchedulerState;
module.exports.evaluateSpeculativeRace = evaluateSpeculativeRace;
module.exports.parseMarkdownChecklistToTasks = parseMarkdownChecklistToTasks;

// detect stalled tasks that have stayed pending despite all upstream dependencies finishing
function findReadyButUnclaimedTasks(scheduler) {
  const ready = [];
  for (const task of scheduler.tasks.values()) {
    if (task.status !== 'pending') continue;
    // check whether every upstream dependency is marked done
    const allDone = task.deps.every((d) => {
      const dep = scheduler.tasks.get(d);
      return dep && dep.status === 'done';
    });
    if (allDone) ready.push(task);
  }
  // sort highest priority unclaimed tasks first
  ready.sort((a, b) => b.priority - a.priority || b.weight - a.weight);
  return ready;
}

// compute per-file contention heatmap across the entire DAG so hot monolith files are spotted early
function computeFileContentionHeatmap(rawTasks = []) {
  const counts = new Map();
  // count how many tasks declare each file path
  for (const t of rawTasks) {
    for (const file of (t && Array.isArray(t.files)) ? t.files : []) {
      const norm = path.normalize(file);
      if (!counts.has(norm)) counts.set(norm, { file: norm, tasks: [] });
      counts.get(norm).tasks.push(String(t.id || ''));
    }
  }
  // rank most contended files at the top
  return Array.from(counts.values())
    .map((item) => ({ file: item.file, taskCount: item.tasks.length, tasks: item.tasks }))
    .sort((a, b) => b.taskCount - a.taskCount);
}

// split a high-contention task group into sequential lock-chains automatically
function injectFileMutexEdges(rawTasks = []) {
  const cloned = rawTasks.map((t) => ({ ...t, deps: Array.isArray(t.deps) ? t.deps.slice() : [] }));
  const lastOwnerByFile = new Map();
  // chain sequential tasks touching the same file via synthetic dep edges
  for (const task of cloned) {
    for (const file of Array.isArray(task.files) ? task.files : []) {
      const norm = path.normalize(file);
      const prevOwner = lastOwnerByFile.get(norm);
      // inject synthetic dependency edge on previous writer of this file
      if (prevOwner && prevOwner !== task.id && !task.deps.includes(prevOwner)) {
        task.deps.push(prevOwner);
      }
      lastOwnerByFile.set(norm, task.id);
    }
  }
  // return mutex-serialized task array
  return cloned;
}

// verify a candidate parallel wave plan preserves every dependency ordering constraint
function verifyWavePlanOrdering(rawTasks = [], waves = []) {
  const waveIndexById = new Map();
  for (let w = 0; w < waves.length; w++) {
    for (const t of waves[w] || []) waveIndexById.set(t.id, w);
  }
  const violations = [];
  // every dep must appear in an earlier wave index than its dependent task
  for (const t of rawTasks) {
    const myWave = waveIndexById.get(t.id);
    if (myWave === undefined) {
      violations.push({ type: 'missing-task', taskId: t.id });
      continue;
    }
    // verify all upstream deps sit strictly before myWave
    for (const depId of t.deps || []) {
      const depWave = waveIndexById.get(depId);
      if (depWave === undefined || depWave >= myWave) {
        violations.push({ type: 'dependency-order-violation', taskId: t.id, depId, taskWave: myWave, depWave });
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

// format compact 1-line progress bar string for CLI swarm status output
function formatSwarmStatusLine(scheduler) {
  const snap = scheduler.snapshot();
  const pct = snap.total > 0 ? Math.round((snap.counts.done / snap.total) * 100) : 100;
  return `Swarm: ${snap.counts.done}/${snap.total} done (${pct}%) | running=${snap.counts.running} | pending=${snap.counts.pending} | failed=${snap.counts.failed} | workers=${snap.activeWorkers}/${snap.maxConcurrency}`;
}

// export wave contention and verification helpers
module.exports.findReadyButUnclaimedTasks = findReadyButUnclaimedTasks;
module.exports.computeFileContentionHeatmap = computeFileContentionHeatmap;
module.exports.injectFileMutexEdges = injectFileMutexEdges;
module.exports.verifyWavePlanOrdering = verifyWavePlanOrdering;
module.exports.formatSwarmStatusLine = formatSwarmStatusLine;

// brute-force retry backoff + jitter calculator so 50 workers don't thundering-herd git at once
function computeRetryBackoffMs(attempt = 0, baseMs = 250, maxMs = 15000) {
  const n = Math.max(0, Math.floor(Number(attempt) || 0));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.min(10, n)));
  // deterministic pseudo-jitter based on attempt + pid so tests stay predictable
  const jitter = ((n * 73 + process.pid) % 100) / 100;
  return Math.min(maxMs, Math.round(exp * (0.75 + jitter * 0.5)));
}

// build a dead-simple deadlock watchdog that inspects active worker leases vs DAG deps
function detectLiveWorkerDeadlock(scheduler) {
  const active = Array.from(scheduler.activeWorkers.values());
  const pending = [];
  for (const t of scheduler.tasks.values()) {
    if (t.status === 'pending') pending.push(t);
  }
  // if zero active workers AND pending tasks remain, check why nothing is runnable
  if (active.length === 0 && pending.length > 0) {
    const blockedReasons = [];
    for (const t of pending) {
      // gather upstream dep ids still not marked done
      const unmet = t.deps.filter((d) => {
        const dep = scheduler.tasks.get(d);
        return !dep || dep.status !== 'done';
      });
      blockedReasons.push({ taskId: t.id, unmetDeps: unmet });
    }
    // report deadlocked tasks and unmet deps
    return { deadlocked: true, pendingCount: pending.length, blockedReasons };
  }
  return { deadlocked: false, activeCount: active.length, pendingCount: pending.length };
}

// split huge monorepo file lists into balanced worker shards by byte size not file count
function shardFilesByByteWeight(fileStats = [], shardCount = 4) {
  const count = Math.max(1, Math.floor(Number(shardCount) || 4));
  const buckets = Array.from({ length: count }, (_, idx) => ({ shard: idx + 1, bytes: 0, files: [] }));
  // sort largest files first so LPT greedy packing keeps shards balanced
  const sorted = fileStats.slice().sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
  for (const item of sorted) {
    let minBucket = buckets[0];
    for (let i = 1; i < buckets.length; i++) {
      if (buckets[i].bytes < minBucket.bytes) minBucket = buckets[i];
    }
    // assign file to lightest shard
    minBucket.files.push(item.file);
    minBucket.bytes += Math.max(1, Number(item.bytes) || 1);
  }
  return buckets;
}

// compute exact critical-path slack (float) per task so we know which tasks can slip without delaying finish
function computeTaskSlackMetrics(rawTasks = []) {
  const waveInfo = computeExecutionWaves(rawTasks);
  if (!waveInfo.ok) return { ok: false, cycles: waveInfo.cycles, slack: {} };
  const { nodes } = normalizeTaskGraph(rawTasks);
  const earlyFinish = new Map();
  // forward pass: earliest start + finish
  for (const id of waveInfo.order) {
    const node = nodes.get(id);
    let es = 0;
    for (const d of node.deps) es = Math.max(es, earlyFinish.get(d) || 0);
    earlyFinish.set(id, es + node.weight);
  }
  const projectEnd = Math.max(0, ...Array.from(earlyFinish.values()));
  const lateFinish = new Map();
  for (const id of nodes.keys()) lateFinish.set(id, projectEnd);
  // backward pass in reverse topo order for latest finish
  for (let i = waveInfo.order.length - 1; i >= 0; i--) {
    const id = waveInfo.order[i];
    const node = nodes.get(id);
    const lf = lateFinish.get(id);
    const ls = lf - node.weight;
    // tighten upstream dep latestFinish to <= our latestStart
    for (const d of node.deps) {
      if (ls < lateFinish.get(d)) lateFinish.set(d, ls);
    }
  }
  // slack = lateFinish - earlyFinish (0 means task sits directly on critical path!)
  const slack = {};
  for (const id of waveInfo.order) {
    slack[id] = Number(((lateFinish.get(id) || 0) - (earlyFinish.get(id) || 0)).toFixed(2));
  }
  return { ok: true, projectEnd, slack };
}

// run a multi-wave priority-and-collision validation suite over any candidate task list
function validateSwarmPlanIntegrity(rawTasks = []) {
  const norm = normalizeTaskGraph(rawTasks);
  const cycles = detectTaskCycles(norm.nodes);
  if (cycles.length > 0) return { ok: false, stage: 'cycles', cycles, warnings: norm.warnings };
  // build safe non-colliding waves and verify dependency ordering
  const safe = serializeCollidingWaves(rawTasks);
  if (!safe.ok) return { ok: false, stage: 'waves', stalled: safe.stalled || [] };
  const orderCheck = verifyWavePlanOrdering(rawTasks, safe.waves);
  const slack = computeTaskSlackMetrics(rawTasks);
  // pack full integrity summary
  return {
    ok: orderCheck.ok,
    waves: safe.waves.length,
    collisionsRemaining: safe.collisionsRemaining,
    violations: orderCheck.violations,
    projectEndWeight: slack.projectEnd, // critical path duration
    warnings: norm.warnings,
  };
}

module.exports.computeRetryBackoffMs = computeRetryBackoffMs;
module.exports.detectLiveWorkerDeadlock = detectLiveWorkerDeadlock;
module.exports.shardFilesByByteWeight = shardFilesByByteWeight;
module.exports.computeTaskSlackMetrics = computeTaskSlackMetrics;
module.exports.validateSwarmPlanIntegrity = validateSwarmPlanIntegrity;

// compute concurrency histogram across waves so planner spots single-threaded bottlenecks immediately
function computeWaveConcurrencyHistogram(waves = []) {
  const histogram = [];
  let peak = 0;
  let totalTasks = 0;
  // inspect width of each wave
  for (let i = 0; i < waves.length; i++) {
    const width = Array.isArray(waves[i]) ? waves[i].length : 0;
    totalTasks += width;
    if (width > peak) peak = width;
    histogram.push({ wave: i + 1, concurrency: width });
  }
  // compute mean parallelism across all waves
  const average = waves.length > 0 ? Number((totalTasks / waves.length).toFixed(2)) : 0;
  return { waveCount: waves.length, totalTasks, peakConcurrency: peak, avgConcurrency: average, histogram };
}

// locate leaf tasks holding up the highest number of downstream dependents
function findHighImpactLeafTasks(rawTasks = [], limit = 5) {
  const { nodes } = normalizeTaskGraph(rawTasks);
  const impact = [];
  // count transitive dependents for every root/leaf task
  for (const [id, node] of nodes.entries()) {
    if (node.deps.length > 0) continue;
    const res = propagateFailureCascade(rawTasks, id);
    impact.push({ taskId: id, title: node.title, downstreamBlocked: res.blocked.length });
  }
  impact.sort((a, b) => b.downstreamBlocked - a.downstreamBlocked);
  return impact.slice(0, limit);
}

// merge task metadata updates cleanly without wiping dependency edges
function patchTaskMetadata(scheduler, taskId, updates = {}) {
  const task = scheduler.tasks.get(taskId);
  if (!task) return { ok: false, reason: 'unknown-task' };
  // only allow safe mutable fields to be updated live
  if (typeof updates.title === 'string' && updates.title.trim()) task.title = updates.title.trim();
  if (Number.isFinite(Number(updates.priority))) task.priority = Number(updates.priority);
  if (Number.isFinite(Number(updates.weight))) task.weight = Math.max(1, Number(updates.weight));
  if (VALID_TASK_STATUSES.has(updates.status)) task.status = updates.status;
  return { ok: true, task: { ...task } };
}

// export wave histogram, impact finder, and live metadata patcher
module.exports.computeWaveConcurrencyHistogram = computeWaveConcurrencyHistogram;
module.exports.findHighImpactLeafTasks = findHighImpactLeafTasks;
module.exports.patchTaskMetadata = patchTaskMetadata;

// detect idle worker slots and emit concrete dispatch instructions for runner loop
function planNextWorkerDispatches(scheduler, workerIds = []) {
  const ready = findReadyButUnclaimedTasks(scheduler);
  const assignments = [];
  // filter out worker ids currently busy on active tasks
  const freeWorkers = workerIds.filter((w) => !scheduler.activeWorkers.has(w));
  const count = Math.min(ready.length, freeWorkers.length, Math.max(0, scheduler.maxConcurrency - scheduler.activeWorkers.size));
  for (let i = 0; i < count; i++) {
    // pair highest-priority ready task with next idle worker
    const task = ready[i];
    const workerId = freeWorkers[i];
    if (scheduler.claimTask(task.id, workerId)) {
      assignments.push({ workerId, taskId: task.id, title: task.title, files: task.files || [] });
    }
  }
  return { dispatched: assignments.length, assignments, remainingReady: Math.max(0, ready.length - count) };
}

// build a compact JSON summary of completed vs failed tasks for final run evidence
function summarizeSwarmOutcome(scheduler) {
  const done = [];
  const failed = [];
  const pending = [];
  // bucket every task in scheduler by final status
  for (const t of scheduler.tasks.values()) {
    if (t.status === 'done') done.push(t.id);
    else if (t.status === 'failed') failed.push({ id: t.id, error: t.error || 'unknown', retries: t.retries });
    else pending.push(t.id);
  }
  return { ok: failed.length === 0 && pending.length === 0, doneCount: done.length, failedCount: failed.length, pendingCount: pending.length, done, failed, pending };
}

module.exports.planNextWorkerDispatches = planNextWorkerDispatches;
module.exports.summarizeSwarmOutcome = summarizeSwarmOutcome;
