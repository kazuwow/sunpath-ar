import * as SunCalc from 'suncalc';
import { addDays, jstHours, jstMidnight, JST_OFFSET_MIN, type YMD } from './time';

/**
 * 太陽の位置と軌道。
 * suncalc v2 は角度が度で、方位は「北0°・時計回り」、高度は大気差込みの見かけの高度を返す。
 */
export interface SunPoint {
  time: Date;
  /** 方位[°]、北0°・時計回り */
  az: number;
  /** 見かけの高度[°]（大気差込み） */
  alt: number;
}

export function sunPosition(time: Date, lat: number, lon: number): SunPoint {
  const p = SunCalc.getPosition(time, lat, lon);
  return { time, az: ((p.azimuth % 360) + 360) % 360, alt: p.altitude };
}

/** 平らな地平線での日の出・日の入り（太陽の上端が地平線に接する時刻、標高0m） */
export function flatSunTimes(ymd: YMD, lat: number, lon: number): { sunrise: Date | null; sunset: Date | null; noon: Date } {
  const t = SunCalc.getTimes(new Date(jstMidnight(ymd).getTime() + 12 * 3_600_000), lat, lon, 0, JST_OFFSET_MIN);
  return { sunrise: t.sunrise, sunset: t.sunset, noon: t.solarNoon };
}

/** その日の太陽の軌道（stepMin 分刻み、高度 minAlt 以上の部分） */
export function sunPath(ymd: YMD, lat: number, lon: number, stepMin = 5, minAlt = -2): SunPoint[] {
  const start = jstMidnight(ymd).getTime();
  const out: SunPoint[] = [];
  for (let m = 0; m <= 24 * 60; m += stepMin) {
    const p = sunPosition(new Date(start + m * 60_000), lat, lon);
    if (p.alt >= minAlt) out.push(p);
  }
  return out;
}

/** 1時間ごとの時刻マーク（太陽が地平線より上にある時刻のみ） */
export function hourMarks(ymd: YMD, lat: number, lon: number, minAlt = 0): Array<SunPoint & { hour: number }> {
  const start = jstMidnight(ymd).getTime();
  const out: Array<SunPoint & { hour: number }> = [];
  for (let h = 0; h <= 24; h++) {
    const p = sunPosition(new Date(start + h * 3_600_000), lat, lon);
    if (p.alt >= minAlt) out.push({ ...p, hour: Math.round(jstHours(p.time)) });
  }
  return out;
}

/** 南中高度（その日の最大高度） */
export function noonAltitude(ymd: YMD, lat: number, lon: number): number {
  const { noon } = flatSunTimes(ymd, lat, lon);
  return sunPosition(noon, lat, lon).alt;
}

export interface SeasonDates {
  summer: YMD;
  winter: YMD;
  /** 春分（秋分も軌道はほぼ同じなので代表として春分を使う） */
  spring: YMD;
  autumn: YMD;
}

/**
 * その年の夏至・冬至・春分・秋分の日付（JST）。
 * 南中高度が最大・最小の日を夏至・冬至、南中時の太陽赤緯が0°をまたぐ日を春分・秋分とする。
 * 赤緯は「南中高度 = 90° - 緯度 + 赤緯」から求める（大気差の影響は0.02°程度）。
 */
export function seasonDates(year: number, lat: number, lon: number): SeasonDates {
  let summer: YMD = { y: year, m: 6, d: 21 };
  let winter: YMD = { y: year, m: 12, d: 22 };
  let maxAlt = -Infinity;
  let minAlt = Infinity;
  for (let ymd: YMD = { y: year, m: 1, d: 1 }; ymd.y === year; ymd = addDays(ymd, 1)) {
    const a = noonAltitude(ymd, lat, lon);
    if (a > maxAlt) { maxAlt = a; summer = ymd; }
    if (a < minAlt) { minAlt = a; winter = ymd; }
  }
  const decl = (ymd: YMD) => {
    const { noon } = flatSunTimes(ymd, lat, lon);
    return sunGeometricDeclination(noon);
  };
  const crossing = (from: YMD, to: YMD): YMD => {
    let prev = from;
    let prevDecl = decl(prev);
    for (let ymd = addDays(from, 1); !(ymd.m === to.m && ymd.d === to.d); ymd = addDays(ymd, 1)) {
      const dcl = decl(ymd);
      if (Math.sign(dcl) !== Math.sign(prevDecl)) return Math.abs(dcl) < Math.abs(prevDecl) ? ymd : prev;
      prev = ymd;
      prevDecl = dcl;
    }
    return prev;
  };
  return {
    summer,
    winter,
    spring: crossing({ y: year, m: 3, d: 10 }, { y: year, m: 3, d: 31 }),
    autumn: crossing({ y: year, m: 9, d: 15 }, { y: year, m: 10, d: 1 }),
  };
}

/** 太陽の赤緯[°]（低精度の天文式、誤差0.01°程度。春分・秋分の判定用） */
export function sunGeometricDeclination(time: Date): number {
  const d = time.getTime() / 86_400_000 - 10_957.5; // J2000.0 からの日数
  const g = ((357.529 + 0.98560028 * d) * Math.PI) / 180;
  const q = 280.459 + 0.98564736 * d;
  const L = ((q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * Math.PI) / 180;
  const e = ((23.439 - 0.00000036 * d) * Math.PI) / 180;
  return (Math.asin(Math.sin(e) * Math.sin(L)) * 180) / Math.PI;
}
