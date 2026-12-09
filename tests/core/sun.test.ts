import { describe, expect, it } from 'vitest';
import { flatSunTimes, hourMarks, seasonDates, sunPath, sunPosition } from '../../src/core/sun';
import { jstHours, parseYmd } from '../../src/core/time';
import { MAEBASHI, NAOJ_MAEBASHI_2026 } from '../fixtures/naoj-maebashi-2026';

const hm = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
const minutesOfDay = (d: Date) => jstHours(d) * 60;

describe('平地の日の出・日の入りが国立天文台の値と合う（前橋 2026年）', () => {
  for (const row of NAOJ_MAEBASHI_2026) {
    it(row.date, () => {
      const ymd = parseYmd(row.date)!;
      const t = flatSunTimes(ymd, MAEBASHI.lat, MAEBASHI.lon);
      // 暦計算室の値は分単位に丸めた値なので、±1分以内を合格とする
      expect(Math.abs(minutesOfDay(t.sunrise!) - hm(row.rise))).toBeLessThanOrEqual(1);
      expect(Math.abs(minutesOfDay(t.sunset!) - hm(row.set))).toBeLessThanOrEqual(1);
      // 日の出・日の入りの方位も ±0.5° 以内
      expect(Math.abs(sunPosition(t.sunrise!, MAEBASHI.lat, MAEBASHI.lon).az - row.riseAz)).toBeLessThan(0.5);
      expect(Math.abs(sunPosition(t.sunset!, MAEBASHI.lat, MAEBASHI.lon).az - row.setAz)).toBeLessThan(0.5);
    });
  }
});

describe('季節の日付（2026年、暦計算室の暦要項と一致）', () => {
  it('春分 3/20、夏至 6/21、秋分 9/23、冬至 12/22', () => {
    const s = seasonDates(2026, MAEBASHI.lat, MAEBASHI.lon);
    expect(s.spring).toEqual({ y: 2026, m: 3, d: 20 });
    expect(s.summer).toEqual({ y: 2026, m: 6, d: 21 });
    expect(s.autumn).toEqual({ y: 2026, m: 9, d: 23 });
    expect(s.winter).toEqual({ y: 2026, m: 12, d: 22 });
  });
});

describe('軌道と時刻マーク', () => {
  const oniishi = { lat: 36.155, lon: 139.061111 };
  it('南中付近は真南（方位180°）', () => {
    const t = flatSunTimes({ y: 2026, m: 12, d: 22 }, oniishi.lat, oniishi.lon);
    expect(sunPosition(t.noon, oniishi.lat, oniishi.lon).az).toBeCloseTo(180, 0);
  });
  it('冬至の南中高度は 90 - 緯度 - 23.44 前後', () => {
    const t = flatSunTimes({ y: 2026, m: 12, d: 22 }, oniishi.lat, oniishi.lon);
    expect(sunPosition(t.noon, oniishi.lat, oniishi.lon).alt).toBeCloseTo(90 - oniishi.lat - 23.44, 0);
  });
  it('軌道は東から西へ方位が増え続ける', () => {
    const p = sunPath({ y: 2026, m: 6, d: 21 }, oniishi.lat, oniishi.lon);
    for (let i = 1; i < p.length; i++) expect(p[i].az).toBeGreaterThan(p[i - 1].az);
  });
  it('夏至の時刻マークは 5時〜19時（日の入り 19:05）', () => {
    const h = hourMarks({ y: 2026, m: 6, d: 21 }, oniishi.lat, oniishi.lon).map((x) => x.hour);
    expect(h[0]).toBe(5);
    expect(h.at(-1)).toBe(19);
  });
});
