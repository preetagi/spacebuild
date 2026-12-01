// One scoped generation operation. State changes cannot revive a cancelled request.
const transitions = {
  selecting: ['generating', 'activating', 'ready', 'failed', 'cancelled'],
  generating: ['validating', 'failed', 'cancelled'],
  validating: ['activating', 'failed', 'cancelled'],
  activating: ['ready', 'failed'], ready: [], failed: [], cancelled: []
};
export class GenerationOperation {
  constructor(id, baseRevisionId = null) {
    this.id = id; this.baseRevisionId = baseRevisionId; this.phase = 'selecting';
    this.controller = new AbortController(); this.phases = [{ phase: 'selecting', at: performance.now() }];
  }
  get signal() { return this.controller.signal; }
  get canCancel() { return ['selecting', 'generating', 'validating'].includes(this.phase); }
  advance(phase) {
    if (!transitions[this.phase].includes(phase)) return false;
    this.phase = phase; this.phases.push({ phase, at: performance.now() }); return true;
  }
  cancel() { if (!this.canCancel) return false; this.advance('cancelled'); this.controller.abort(); return true; }
}
