/** 时间系统：默认跟随现实时间；可暂停/加速/倒流/跳转任意日期。 */

export class TimeController {
  /** 模拟时刻（Unix ms） */
  dateMs = Date.now();
  /** true = 与现实时钟同步流动 */
  followReal = true;
  /** 时间流速：模拟秒 / 现实秒（负值 = 倒流），仅在 followReal=false 时生效 */
  warp = 0;

  /** 当前时间流向：1 = 正放或跟随现实，0 = 暂停，-1 = 倒流。 */
  get direction(): -1 | 0 | 1 {
    if (this.followReal) return 1;
    if (this.warp > 0) return 1;
    if (this.warp < 0) return -1;
    return 0;
  }

  private lastFrame = performance.now();
  private listeners = new Set<() => void>();

  update(): number {
    const now = performance.now();
    const dtMs = Math.min(now - this.lastFrame, 250); // 标签页切回时不暴走
    this.lastFrame = now;
    if (!this.followReal && this.warp !== 0) {
      // warp = 每真实秒推进的模拟秒数；dtMs 为真实毫秒 → 模拟毫秒 = warp × dtMs
      // （此前误写 warp×dtMs/1000，实际流速比标注慢 1000 倍——"1秒=1周"只有 10 分钟）
      this.dateMs += this.warp * dtMs;
    } else if (this.followReal) {
      this.dateMs = Date.now();
    }
    return dtMs;
  }

  /** 倒流/正放切换：返回是否处于倒流状态 */
  toggleReverse(): boolean {
    this.followReal = false;
    this.warp = -this.warp || -3600;
    this.emit();
    return this.warp < 0;
  }

  setWarp(warp: number): void {
    this.followReal = warp === 0;
    this.warp = warp;
    this.emit();
  }

  pause(): void {
    if (this.followReal) { this.followReal = false; this.warp = 0; }
    else this.warp = this.warp === 0 ? 3600 : 0;
    this.emit();
  }

  goNow(): void {
    this.dateMs = Date.now();
    this.followReal = true;
    this.warp = 0;
    this.emit();
  }

  jumpTo(ms: number): void {
    this.dateMs = ms;
    this.followReal = false;
    this.emit();
  }

  onChange(fn: () => void): void { this.listeners.add(fn); }
  private emit(): void { this.listeners.forEach((f) => f()); }
}
