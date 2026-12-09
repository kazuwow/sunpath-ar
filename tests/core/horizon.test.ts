import { describe, expect, it } from 'vitest';
import { apparentElevation, computeHorizon, destination, distanceAndAzimuth, horizonAt } from '../../src/core/horizon';

const O = { lat: 36.155, lon: 139.061111 };

describe('destination / distanceAndAzimuth', () => {
  it('往復で一致する', () => {
    for (const az of [0, 45, 90, 180, 268.7, 359]) {
      const p = destination(O.lat, O.lon, az, 12_800);
      const r = distanceAndAzimuth(O.lat, O.lon, p.lat, p.lon);
      expect(r.distance).toBeCloseTo(12_800, 3);
      const diff = ((r.azimuth - az + 540) % 360) - 180;
      expect(diff).toBeCloseTo(0, 6);
    }
  });
  it('西御荷鉾山（地理院の座標）は鬼石総合支所から 方位268.7°・12.8km', () => {
    const r = distanceAndAzimuth(O.lat, O.lon, 36.152254, 138.918307);
    expect(r.azimuth).toBeCloseTo(268.7, 1);
    expect(r.distance / 1000).toBeCloseTo(12.8, 1);
  });
});

describe('computeHorizon', () => {
  it('平らな地面では、地球の丸みでわずかに下向き（最大 -0.037°付近）', () => {
    const h = computeHorizon({ ...O, groundElevation: 100, sampler: () => 100, azStep: 30 });
    for (const v of h.elevation) {
      expect(v).toBeLessThan(0);
      expect(v).toBeGreaterThan(-0.05);
    }
    // 理論値: -2√(1.5 × (1-k)/2R) [rad]
    const theory = (-2 * Math.sqrt(1.5 * (0.87 / (2 * 6_371_000))) * 180) / Math.PI;
    expect(h.elevation[0]).toBeCloseTo(theory, 2);
  });

  it('作り物の山: 真西 5km に標高 600m の峰があれば、その方位の地平線はその峰の仰角', () => {
    const peak = destination(O.lat, O.lon, 270, 5_000);
    const sampler = (lat: number, lon: number) => {
      const r = distanceAndAzimuth(peak.lat, peak.lon, lat, lon).distance;
      return r < 40 ? 600 : 100;
    };
    const h = computeHorizon({ ...O, groundElevation: 100, sampler, azStep: 0.5 });
    const expected = apparentElevation(600, 101.5, 5_000);
    expect(horizonAt(h, 270)).toBeCloseTo(expected, 1);
    expect(h.distance[540]).toBeGreaterThan(4_950);
    expect(h.distance[540]).toBeLessThan(5_050);
    // 反対側（東）は平ら
    expect(horizonAt(h, 90)).toBeLessThan(0);
  });

  it('手前の尾根が奥の高い山を隠す', () => {
    // 西 1km に 300m の尾根（仰角 約11°）、西 12km に 1300m の山（仰角 約5.6°）
    const sampler = (_lat: number, _lon: number, d: number) => (Math.abs(d - 1_000) < 20 ? 300 : Math.abs(d - 12_000) < 200 ? 1_300 : 100);
    const h = computeHorizon({ ...O, groundElevation: 100, sampler, azStep: 90 });
    const west = h.elevation[3];
    expect(west).toBeCloseTo(apparentElevation(300, 101.5, h.distance[3]), 3);
    expect(h.distance[3]).toBeLessThan(1_100);
  });

  it('足元 100m 以内の段差は地平線に含めない（既定）', () => {
    const sampler = (_lat: number, _lon: number, d: number) => (d < 60 ? 110 : 100);
    const h = computeHorizon({ ...O, groundElevation: 100, sampler, azStep: 90 });
    for (const v of h.elevation) expect(v).toBeLessThan(0);
    const h20 = computeHorizon({ ...O, groundElevation: 100, sampler, azStep: 90, minDistance: 20 });
    for (const v of h20.elevation) expect(v).toBeGreaterThan(10);
  });

  it('無効値（NaN）は飛ばす', () => {
    const h = computeHorizon({ ...O, groundElevation: 100, sampler: () => Number.NaN, azStep: 90 });
    expect(Array.from(h.elevation)).toEqual([0, 0, 0, 0]);
  });
});

describe('apparentElevation', () => {
  it('25km 先は地球の丸みと大気差で約43m低く見える', () => {
    const flat = (Math.atan((0 - 0) / 25_000) * 180) / Math.PI;
    const e = apparentElevation(0, 0, 25_000);
    expect(Math.tan((e * Math.PI) / 180) * 25_000).toBeCloseTo(-42.7, 0);
    expect(flat).toBe(0);
  });
});
