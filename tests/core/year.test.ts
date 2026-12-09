import { describe, expect, it } from 'vitest';
import { yearSunshine } from '../../src/core/year';
import type { Horizon } from '../../src/core/horizon';

describe('yearSunshine', () => {
  it('2026年は365日、平地の日照は夏至付近が最長・冬至付近が最短', async () => {
    const flat: Horizon = { azStep: 0.5, elevation: new Float32Array(720), distance: new Float32Array(720) };
    const y = await yearSunshine(2026, 36.155, 139.061111, flat, { stepMin: 5 });
    expect(y).toHaveLength(365);
    const max = y.reduce((a, b) => (b.s.flatMinutes > a.s.flatMinutes ? b : a));
    const min = y.reduce((a, b) => (b.s.flatMinutes < a.s.flatMinutes ? b : a));
    expect(max.ymd.m).toBe(6);
    expect(min.ymd.m).toBe(12);
    // 平らな地平線なら、地形込みと平地はほぼ同じ
    for (const d of y) expect(Math.abs(d.s.minutes - d.s.flatMinutes)).toBeLessThanOrEqual(3);
  });
});
