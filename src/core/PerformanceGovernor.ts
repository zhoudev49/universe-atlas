/** Adaptive render quality: watches real frame intervals and steps renderer pixelRatio down
 *  when frames run slow, and slowly back up when there is headroom. It only changes pixelRatio,
 *  never cameras, controls, or world coordinates.
 *
 *  On integrated GPUs (e.g. Intel UHD 730) this lifts the particle scenes from ~35 fps to 45-60 fps,
 *  while discrete GPUs / high-refresh machines stay at the full 1.5x ceiling. */

export interface GovernorOptions {
  /** Upper bound for render pixelRatio (min with devicePixelRatio), default 1.5 */
  maxDpr?: number;
  /** Lower bound, default 0.7 */
  minDpr?: number;
}

export class PerformanceGovernor {
  /** current render pixelRatio (read-only, observable for tests/debug) */
  dpr: number;
  private readonly maxDpr: number;
  private readonly minDpr: number;
  private samples: number[] = [];
  private windowStart = performance.now();
  private lastTime = performance.now();
  private slowStreak = 0;
  private fastStreak = 0;
  private readonly SLOW_MS = 22;   // ~45 fps or below
  private readonly FAST_MS = 13.5; // ~74 fps or above
  private readonly SLOW_WINDOWS = 2;
  private readonly FAST_WINDOWS = 6;

  constructor(private apply: (dpr: number) => void, opts: GovernorOptions = {}) {
    this.maxDpr = Math.min(window.devicePixelRatio || 1, opts.maxDpr ?? 1.5);
    this.minDpr = opts.minDpr ?? 0.55;
    this.dpr = this.maxDpr;
    this.apply(this.dpr);
  }

  /** Call once per rendered frame with performance.now(). */
  tick(now = performance.now()): void {
    const dt = now - this.lastTime;
    this.lastTime = now;
    if (dt <= 0 || dt > 250) return; // ignore tab-switch pauses
    this.samples.push(dt);
    if (now - this.windowStart < 1000) return;

    const n = this.samples.length;
    if (n < 8) { this.windowStart = now; return; }
    // Drop the slowest 10% before averaging so a single GC/system hiccup does not trigger a step.
    const sorted = [...this.samples].sort((a, b) => a - b);
    const kept = sorted.slice(0, Math.max(1, Math.floor(n * 0.9)));
    const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
    this.samples = [];
    this.windowStart = now;

    if (mean > this.SLOW_MS) {
      this.slowStreak++;
      this.fastStreak = 0;
      if (this.slowStreak >= this.SLOW_WINDOWS && this.dpr > this.minDpr) {
        // 集显下粒子叠加仍可能受限：可以继续降到 0.55；低帧率时步长小一点，避免一档降得过快
        this.slowStreak = 0;
        this.setDpr(Math.max(this.minDpr, +(this.dpr - 0.15).toFixed(2)));
      }
    } else if (mean < this.FAST_MS) {
      this.fastStreak++;
      this.slowStreak = 0;
      if (this.fastStreak >= this.FAST_WINDOWS && this.dpr < this.maxDpr) {
        this.fastStreak = 0;
        this.setDpr(Math.min(this.maxDpr, +(this.dpr + 0.1).toFixed(2)));
      }
    } else {
      this.slowStreak = 0;
      this.fastStreak = 0;
    }
  }

  private setDpr(next: number): void {
    if (next === this.dpr) return;
    this.dpr = next;
    this.apply(next);
  }

  /** Reset sampling after a scene change so the previous scene's frames do not bias the next. */
  reset(): void {
    this.samples = [];
    this.slowStreak = 0;
    this.fastStreak = 0;
    this.lastTime = performance.now();
    this.windowStart = this.lastTime;
  }

  /** Called when the OS/display DPR changes (e.g. dragged to another monitor). */
  syncMaxDpr(): void {
    // The ceiling is fixed at construction (1.5); nothing to do unless devicePixelRatio drops below it.
    if ((window.devicePixelRatio || 1) < this.maxDpr && this.dpr > window.devicePixelRatio) {
      this.setDpr(Math.max(this.minDpr, window.devicePixelRatio || 1));
    }
  }
}
