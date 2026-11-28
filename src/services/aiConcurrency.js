'use strict';
// Bounded process-local admission shared by every agent/request.
class AIConcurrency {
  constructor(totalLimit = 32, queueLimit = 64) {
    this.totalLimit = totalLimit; this.queueLimit = queueLimit;
    this.total = 0; this.accounts = new Map(); this.queue = [];
  }
  acquire(owner, limit) {
    if (this.queue.length >= this.queueLimit) return Promise.reject(Error('AI request queue is full. Wait for current analyses to finish.'));
    return new Promise(resolve => { this.queue.push({ owner, limit, resolve }); this.drain(); });
  }
  drain() {
    while (this.total < this.totalLimit) {
      const index = this.queue.findIndex(item => (this.accounts.get(item.owner) || 0) < item.limit);
      if (index < 0) return;
      const { owner, resolve } = this.queue.splice(index, 1)[0];
      this.total++; this.accounts.set(owner, (this.accounts.get(owner) || 0) + 1);
      let released = false;
      resolve(() => {
        if (released) return; released = true;
        this.total--;
        const remaining = this.accounts.get(owner) - 1;
        if (remaining) this.accounts.set(owner, remaining); else this.accounts.delete(owner);
        this.drain();
      });
    }
  }
}
module.exports = AIConcurrency;
