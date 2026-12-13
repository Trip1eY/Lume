// Progress is unique, verified range coverage, not the number of HTTP chunks.
export class AnalysisPolling {
  private status = '';
  private covered = 0;
  private changedAt = 0;
  private delay = 0;

  next(status: 'waiting' | 'analyzing', bytes: number, now: number): number | null {
    if (status !== this.status || bytes > this.covered) {
      this.status = status;
      this.covered = bytes;
      this.changedAt = now;
      this.delay = 2000;
    } else {
      const remaining = (status === 'waiting' ? 30_000 : 90_000) - (now - this.changedAt);
      if (remaining <= 0) return null;
      this.delay = Math.min(remaining, 8000, this.delay * 2);
    }
    return this.delay;
  }
}
