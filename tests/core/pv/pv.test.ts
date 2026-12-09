import { beforeAll, describe, expect, it } from 'vitest';
import type { Horizon } from '../../../src/core/horizon';
import { DEFAULT_ARRAY, monthlyYield } from '../../../src/core/pv/array';
import { nearestStation, STATIONS } from '../../../src/core/pv/climate';
import { monthlyDiffuseFraction, skyViewFactor } from '../../../src/core/pv/irradiance';
import { DEFAULT_SYSTEM, requiredKWp, rowPitch, runYear, sizeArray, sizeBattery, monthLoad } from '../../../src/core/pv/offgrid';
import { prepareSky, type SkyYear } from '../../../src/core/pv/sky';

const O = { lat: 36.155, lon: 139.061111 }; // 鬼石総合支所付近
const flatHorizon = (deg: number): Horizon => ({ azStep: 0.5, elevation: new Float32Array(720).fill(deg), distance: new Float32Array(720) });
const maebashi = STATIONS[0];

describe('気候データ', () => {
  it('鬼石からいちばん近い日射の観測所は前橋（約28km）', () => {
    const r = nearestStation(O.lat, O.lon);
    expect(r.station.name).toBe('前橋');
    expect(r.km).toBeGreaterThan(20);
    expect(r.km).toBeLessThan(35);
  });
  it('各観測所は12か月そろっている', () => {
    for (const s of STATIONS) for (const k of ['ghi', 'tMean', 'tMax', 'tMin', 'sunHours'] as const) expect(s[k]).toHaveLength(12);
  });
});

describe('日射の式', () => {
  it('天空率: 山がなく水平なら1、垂直なら0.5、傾き30°なら (1+cos30°)/2', () => {
    expect(skyViewFactor(null, 0, 180)).toBeCloseTo(1, 2);
    expect(skyViewFactor(null, 90, 180)).toBeCloseTo(0.5, 2);
    expect(skyViewFactor(null, 30, 180)).toBeCloseTo((1 + Math.cos(Math.PI / 6)) / 2, 2);
  });
  it('天空率: 周りが一様に10°の山なら水平面で cos²10°', () => {
    expect(skyViewFactor(flatHorizon(10), 0, 180)).toBeCloseTo(Math.cos((10 * Math.PI) / 180) ** 2, 2);
  });
  it('散乱比（Erbs 月平均の式）', () => {
    expect(monthlyDiffuseFraction(0.5, 75)).toBeCloseTo(0.391, 3);
    expect(monthlyDiffuseFraction(0.3, 75)).toBeGreaterThan(monthlyDiffuseFraction(0.6, 75));
  });
});

describe('発電量', () => {
  let flat: SkyYear;
  let walled: SkyYear;
  beforeAll(async () => {
    flat = await prepareSky({ year: 2026, ...O, elevation: 112, station: maebashi, horizon: flatHorizon(0) });
    walled = await prepareSky({ year: 2026, ...O, elevation: 112, station: maebashi, horizon: flatHorizon(20) });
  });

  it('晴れ具合 KT は日本の内陸の月平均としてありそうな範囲（0.35〜0.65）', () => {
    for (const m of flat.months) {
      expect(m.kt).toBeGreaterThan(0.35);
      expect(m.kt).toBeLessThan(0.65);
    }
  });

  it('山がなく水平なら、パネル面の日射は観測所の全天日射量と2%以内で一致（配分しても量が変わらない）', () => {
    const ys = monthlyYield(flat, { ...DEFAULT_ARRAY, tilt: 0, albedo: 0 });
    for (const y of ys) {
      expect(Math.abs(y.poaDaily / y.stationGhiDaily - 1)).toBeLessThan(0.02);
      expect(Math.abs(y.siteGhiDaily / y.stationGhiDaily - 1)).toBeLessThan(0.02);
    }
  });

  it('南向き30°の年間発電量は 1kW あたり 1100〜1450 kWh（関東の一般的な目安の範囲）', () => {
    const ys = monthlyYield(flat, DEFAULT_ARRAY);
    const annual = ys.reduce((a, y) => a + y.days * y.dailyKWhPerKWp, 0);
    expect(annual).toBeGreaterThan(1100);
    expect(annual).toBeLessThan(1450);
  });

  it('冬は傾きを大きくしたほうが発電が多く、夏は少ない', () => {
    const a30 = monthlyYield(flat, { ...DEFAULT_ARRAY, tilt: 30 });
    const a60 = monthlyYield(flat, { ...DEFAULT_ARRAY, tilt: 60 });
    expect(a60[11].dailyKWhPerKWp).toBeGreaterThan(a30[11].dailyKWhPerKWp);
    expect(a60[5].dailyKWhPerKWp).toBeLessThan(a30[5].dailyKWhPerKWp);
  });

  it('周りが20°の山だと、冬の発電は大きく減り、夏の減り方は小さい', () => {
    const f = monthlyYield(flat, DEFAULT_ARRAY);
    const w = monthlyYield(walled, DEFAULT_ARRAY);
    const ratio = (m: number) => w[m - 1].dailyKWhPerKWp / f[m - 1].dailyKWhPerKWp;
    expect(ratio(12)).toBeLessThan(0.75);
    expect(ratio(6)).toBeGreaterThan(0.8);
    expect(ratio(6)).toBeGreaterThan(ratio(12));
    // terrain=false なら山がない計算になる
    const wf = monthlyYield(walled, DEFAULT_ARRAY, false);
    expect(wf[11].dailyKWhPerKWp).toBeCloseTo(f[11].dailyKWhPerKWp, 3);
  });

  it('パネルと蓄電池の規模: おすすめの規模なら平均の天気で一年中不足しない', () => {
    const ys = monthlyYield(walled, DEFAULT_ARRAY);
    const p = { ...DEFAULT_SYSTEM, dailyLoad: 5 };
    const size = sizeArray(ys, p);
    expect(size.allYear).toBeGreaterThanOrEqual(size.winter);
    expect(size.allYear).toBeGreaterThanOrEqual(size.summer);
    expect(size.annual).toBeLessThan(size.allYear);
    expect([11, 12, 1]).toContain(size.worstMonth);
    const bat = sizeBattery(ys, size.recommended, p);
    expect(bat.autonomy).toBeCloseTo((5 / p.inverterEff) * 2, 6);
    expect(bat.nominal).toBeCloseTo(bat.usable / p.dod, 6);
    const runs = runYear(ys, size.recommended, bat.usable, p);
    for (const r of runs) {
      expect(r.load).toBeCloseTo(monthLoad(p, r.month), 3);
      expect(r.shortfall).toBeLessThan(0.01);
    }
    // 余裕なしの「一年中」容量でも、いちばん厳しい月がちょうど釣り合う
    const worst = ys[size.worstMonth - 1];
    const tight = runYear([worst], size.allYear, Infinity, p)[0];
    expect(tight.shortfall).toBeLessThan(0.05);
  });

  it('消費が倍なら必要なパネルもほぼ倍', () => {
    const ys = monthlyYield(flat, DEFAULT_ARRAY);
    const a = requiredKWp(ys[11], 5, DEFAULT_SYSTEM);
    const b = requiredKWp(ys[11], 10, DEFAULT_SYSTEM);
    expect(b / a).toBeCloseTo(2, 1);
  });

  it('パネルが小さすぎると不足が出る', () => {
    const ys = monthlyYield(flat, DEFAULT_ARRAY);
    const runs = runYear(ys, 0.5, 5, { ...DEFAULT_SYSTEM, dailyLoad: 5 });
    expect(runs[11].shortfall).toBeGreaterThan(1);
  });
});

describe('列の間隔', () => {
  it('水平に置けば影はできず、間隔はパネルの長さ', () => {
    expect(rowPitch([{ hour: 12, alt: 30, az: 180, visible: true }], 0, 180, 2)).toEqual({ pitch: 2, shadow: 0 });
  });
  it('南中高度30°・傾き30°なら、影の長さ = L sin30° / tan30°', () => {
    const r = rowPitch([{ hour: 12, alt: 30, az: 180, visible: true }], 30, 180, 2);
    expect(r.shadow).toBeCloseTo((2 * 0.5) / Math.tan(Math.PI / 6), 6);
  });
  it('山に隠れている時間は影を考えない', () => {
    const r = rowPitch([{ hour: 9, alt: 5, az: 140, visible: false }, { hour: 12, alt: 30, az: 180, visible: true }], 30, 180, 2);
    expect(r.shadow).toBeCloseTo(1 / Math.tan(Math.PI / 6), 6);
  });
});
