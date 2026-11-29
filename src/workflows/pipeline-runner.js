'use strict';

let schedulerMod = null;
try { schedulerMod = require('./scheduler'); } catch (_) { schedulerMod = null; }
let hooksRunnerMod = null;
try { hooksRunnerMod = require('./hooks-runner'); } catch (_) { hooksRunnerMod = null; }

// stateful multi-stage pipeline runner: step dependencies, retries, blackboard outputs, pause/cancel & trace log
class PipelineRunner {
  constructor(spec = {}, options = {}) {
    this.id = String(spec.id || `pipe_${Date.now().toString(36)}`);
    this.title = String(spec.title || spec.summary || 'Pipeline');
    this.concurrency = Math.max(1, Math.min(8, Math.floor(Number(options.concurrency) || 1)));
    this.gateRunner = options.gateRunner || (hooksRunnerMod ? new hooksRunnerMod.WorkflowGateRunner(options) : null);
    this.steps = Array.isArray(spec.steps)
      ? spec.steps.map((s, idx) => ({
          id: String((s && s.id) || `step_${idx + 1}`),
          title: String((s && s.title) || `Step ${idx + 1}`),
          toolHint: String((s && s.toolHint) || ''),
          kind: String((s && s.kind) || 'build'),
          deps: Array.isArray(s && s.deps) ? s.deps.map(String) : [],
          gates: Array.isArray(s && s.gates) ? s.gates.map(String) : [],
          retries: Math.max(0, Math.min(5, Math.floor(Number(s && s.retries) || 0))),
          when: s && typeof s.when === 'function' ? s.when : null,
          run: s && typeof s.run === 'function' ? s.run : null,
          status: 'pending',
          attempts: 0,
          startedAt: null,
          finishedAt: null,
          durationMs: 0,
          error: null,
          output: null,
          receipt: null,
        }))
      : [];
    this.blackboard = { ...(options.initialContext || {}) };
    this.events = [];
    this.paused = false;
    this.canceled = false;
    this.onEvent = typeof options.onEvent === 'function' ? options.onEvent : null;
  }

  plan() {
    if (!schedulerMod) return { ok: true, errors: [], waves: [this.steps], criticalPathIds: this.steps.map((s) => s.id), criticalWeight: this.steps.length };
    return schedulerMod.computeExecutionWaves(this.steps);
  }

  _emit(type, payload = {}) {
    const ev = { ts: Date.now(), type, pipelineId: this.id, ...payload };
    this.events.push(ev);
    if (this.events.length > 400) this.events.shift();
    if (this.onEvent) {
      try { this.onEvent(ev); } catch (_) {}
    }
    return ev;
  }

  pause() {
    this.paused = true;
    this._emit('pipeline:paused');
  }

  resume() {
    this.paused = false;
    this._emit('pipeline:resumed');
  }

  cancel() {
    this.canceled = true;
    this._emit('pipeline:canceled');
  }

  _depsSatisfied(step) {
    if (!step.deps.length) return true;
    for (let i = 0; i < step.deps.length; i++) {
      const dep = this.steps.find((s) => s.id === step.deps[i]);
      if (!dep) continue;
      if (dep.status !== 'done' && dep.status !== 'skipped') return false;
    }
    return true;
  }

  _depsFailed(step) {
    for (let i = 0; i < step.deps.length; i++) {
      const dep = this.steps.find((s) => s.id === step.deps[i]);
      if (dep && dep.status === 'failed') return dep.id;
    }
    return null;
  }

  async _runStep(step, index, executor, dryRun) {
    step.status = 'active';
    step.startedAt = Date.now();
    this._emit('step:start', { stepId: step.id, title: step.title, index });

    let doneOk = false;
    let lastErr = null;
    const maxAttempts = 1 + step.retries;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this.canceled) break;
      step.attempts = attempt;
      try {
        let out = null;
        if (dryRun) {
          out = { dryRun: true, stepId: step.id };
        } else if (step.run) {
          out = await step.run(this.blackboard, step);
        } else if (typeof executor === 'function') {
          out = await executor(step, this.blackboard);
        }
        step.output = out;
        if (out && typeof out === 'object' && !Array.isArray(out)) {
          this.blackboard[step.id] = out;
        }
        doneOk = true;
        break;
      } catch (err) {
        lastErr = err && err.message ? err.message : String(err);
        this._emit('step:retry', { stepId: step.id, attempt, maxAttempts, error: lastErr });
      }
    }

    let gatesPassed = true;
    if (doneOk && !dryRun && !this.canceled && step.gates && step.gates.length && this.gateRunner) {
      const gateRes = await this.gateRunner.evaluate(step.gates, { blackboard: this.blackboard, step });
      if (!gateRes.ok) {
        doneOk = false;
        gatesPassed = false;
        lastErr = `Gate failed: ${gateRes.results.filter((g) => !g.ok).map((g) => `${g.gate} (${g.detail})`).join('; ')}`;
      }
    }

    step.finishedAt = Date.now();
    step.durationMs = Math.max(0, step.finishedAt - step.startedAt);
    if (this.canceled) {
      step.status = 'paused';
      return;
    }
    step.status = doneOk ? 'done' : 'failed';
    if (!doneOk) step.error = lastErr || 'Step failed';
    if (hooksRunnerMod && typeof hooksRunnerMod.createStepReceipt === 'function') {
      step.receipt = hooksRunnerMod.createStepReceipt(step, { gatesPassed });
    }
    this._emit(doneOk ? 'step:done' : 'step:failed', doneOk
      ? { stepId: step.id, durationMs: step.durationMs }
      : { stepId: step.id, error: step.error, durationMs: step.durationMs });
  }

  // executes ready steps in topological dependency order (sequentially or batched up to concurrency)
  async run(executor = null, options = {}) {
    const dryRun = Boolean(options.dryRun);
    const graphCheck = schedulerMod ? schedulerMod.validateWorkflowGraph(this.steps) : { ok: true, errors: [] };
    if (!graphCheck.ok) {
      this._emit('pipeline:invalid', { errors: graphCheck.errors });
      return {
        ...this.summary(),
        status: 'failed',
        ok: false,
        errors: graphCheck.errors,
      };
    }

    const concurrency = Math.max(1, Math.min(8, Math.floor(Number(options.concurrency || this.concurrency) || 1)));
    const maxLoops = Math.max(10, this.steps.length * 8);
    let loops = 0;
    this._emit('pipeline:start', { total: this.steps.length, dryRun, concurrency });

    while (loops < maxLoops) {
      loops += 1;
      if (this.canceled) break;
      if (this.paused) {
        await new Promise((r) => setTimeout(r, 20));
        continue;
      }

      const ready = [];
      let skippedAny = false;
      for (let i = 0; i < this.steps.length; i++) {
        const step = this.steps[i];
        if (step.status !== 'pending') continue;

        const failedDep = this._depsFailed(step);
        if (failedDep) {
          step.status = 'skipped';
          step.error = `Skipped because dependency "${failedDep}" failed`;
          this._emit('step:skipped', { stepId: step.id, reason: step.error });
          skippedAny = true;
          continue;
        }
        if (!this._depsSatisfied(step)) continue;

        if (step.when) {
          let allow = true;
          try { allow = Boolean(step.when(this.blackboard, this.steps)); } catch (_) { allow = true; }
          if (!allow) {
            step.status = 'skipped';
            step.error = 'Condition returned false';
            this._emit('step:skipped', { stepId: step.id, reason: step.error });
            skippedAny = true;
            continue;
          }
        }
        ready.push({ step, index: i });
      }

      if (ready.length === 0) {
        if (!skippedAny) break;
        continue;
      }

      const batch = ready.slice(0, concurrency);
      if (concurrency === 1) {
        for (const item of batch) {
          if (this.canceled) break;
          await this._runStep(item.step, item.index, executor, dryRun);
        }
      } else {
        await Promise.all(batch.map((item) => this._runStep(item.step, item.index, executor, dryRun)));
      }
    }

    const summary = this.summary();
    this._emit('pipeline:end', summary);
    return summary;
  }

  summary() {
    let done = 0;
    let failed = 0;
    let skipped = 0;
    let pending = 0;
    let totalDurationMs = 0;
    for (let i = 0; i < this.steps.length; i++) {
      const s = this.steps[i];
      totalDurationMs += Number(s.durationMs) || 0;
      if (s.status === 'done') done += 1;
      else if (s.status === 'failed') failed += 1;
      else if (s.status === 'skipped') skipped += 1;
      else pending += 1;
    }
    return {
      id: this.id,
      title: this.title,
      status: this.canceled ? 'canceled' : failed > 0 ? 'failed' : pending > 0 ? 'active' : 'done',
      ok: failed === 0 && pending === 0 && !this.canceled,
      total: this.steps.length,
      done,
      failed,
      skipped,
      pending,
      totalDurationMs,
      canceled: this.canceled,
      blackboard: this.blackboard,
      steps: this.steps.map((s) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        attempts: s.attempts,
        durationMs: s.durationMs,
        error: s.error,
        output: s.output,
      })),
    };
  }
}

module.exports = { PipelineRunner };
