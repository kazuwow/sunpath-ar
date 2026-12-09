import { describe, expect, it } from 'vitest';
import type { Horizon } from '../../src/core/horizon';
import { daySunshine, formatMinutes } from '../../src/core/sunshine';
import { jstHours } from '../../src/core/time';

const O = { lat: 36.155, lon: 139.061111 };
const flatHorizon = (deg: number): Horizon => ({ azStep: 0.5, elevation: new Float32Array(720).fill(deg), distance: new Float32Array(720) });

describe('daySunshine', () => {
  it('地平線が平らなら、日照の始まりと終わりは平地の日の出・日の入りと ±1分で一致', () => {
    for (const ymd of [{ y: 2026, m: 6, d: 21 }, { y: 2026, m: 12, d: 22 }, { y: 2026, m: 3, d: 20 }]) {
      const s = daySunshine(ymd, O.lat, O.lon, flatHorizon(0));
      expect(Math.abs(s.firstLight!.getTime() - s.flatSunrise!.getTime())).toBeLessThanOrEqual(60_000);
      expect(Math.abs(s.lastLight!.getTime() - s.flatSunset!.getTime())).toBeLessThanOrEqual(60_000);
      expect(Math.abs(s.minutes - s.flatMinutes)).toBeLessThanOrEqual(2);
      expect(s.intervals).toHaveLength(1);
    }
  });

  it('周りが一様に 10° の山なら、日が差すのが遅く、隠れるのが早い', () => {
    const ymd = { y: 2026, m: 12, d: 22 };
    const s = daySunshine(ymd, O.lat, O.lon, flatHorizon(10));
    expect(s.firstLight!.getTime()).toBeGreaterThan(s.flatSunrise!.getTime() + 30 * 60_000);
    expect(s.lastLight!.getTime()).toBeLessThan(s.flatSunset!.getTime() - 30 * 60_000);
    expect(s.minutes).toBeLessThan(s.flatMinutes - 60);
  });

  it('冬至に周りが 35° の山なら、一日中日が当たらない（南中高度 30.4°）', () => {
    const s = daySunshine({ y: 2026, m: 12, d: 22 }, O.lat, O.lon, flatHorizon(35));
    expect(s.minutes).toBe(0);
    expect(s.firstLight).toBeNull();
  });

  it('南だけ高い山（方位170〜190°が40°）なら、昼に一度山に隠れて日照が2区間に分かれる', () => {
    const h = flatHorizon(0);
    for (let az = 170; az <= 190; az += 0.5) h.elevation[az * 2] = 40;
    const s = daySunshine({ y: 2026, m: 12, d: 22 }, O.lat, O.lon, h);
    expect(s.intervals).toHaveLength(2);
    const gapStart = jstHours(s.intervals[0].end);
    expect(gapStart).toBeGreaterThan(10.5);
    expect(gapStart).toBeLessThan(11.8);
  });

  it('formatMinutes', () => {
    expect(formatMinutes(605)).toBe('10時間05分');
  });
});
