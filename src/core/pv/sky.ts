/**
 * 1年分の「時刻ごとの太陽の位置と日射」を前もって計算しておく（パネルの向きに依らない部分）。
 * パネルの向きや容量を変えたときは、この結果を使って速く計算し直せる。
 */
import { horizonAt, type Horizon } from '../horizon';
import { flatSunTimes, sunPosition } from '../sun';
import { addDays, jstMidnight, type YMD } from '../time';
import type { ClimateStation } from './climate';
import { diffuseWeight, extraterrestrialNormal, globalWeight, monthlyDiffuseFraction } from './irradiance';

/** 時刻の刻み[分] */
export const STEP_MIN = 5;
export const STEPS_PER_DAY = (24 * 60) / STEP_MIN;
const STEP_H = STEP_MIN / 60;
const RAD = Math.PI / 180;
/** 気温の高さによる減り方[℃/m] */
const LAPSE = 0.0065;

export interface SkyMonth {
  month: number;
  days: number;
  /** 晴れ具合（全天日射量 / 大気外の日射量） */
  kt: number;
  /** 散乱比 */
  diffuseFraction: number;
  /** 以下は days × STEPS_PER_DAY の配列（日ごと・時刻ごと） */
  alt: Float32Array;
  az: Float32Array;
  /** 直達日射（太陽に正対した面）[W/m²]（山の遮りは含まない） */
  beamNormal: Float32Array;
  /** 水平面の散乱日射[W/m²]（山がない場合の空全体から） */
  diffuse: Float32Array;
  /** 直達光の強さの割合（Hay-Davies の異方性指数） */
  anisotropy: Float32Array;
  /** 気温[℃] */
  temp: Float32Array;
  /** 太陽（中心）が山の稜線より上にあるか（1/0） */
  visible: Uint8Array;
}

export interface SkyYear {
  year: number;
  lat: number;
  lon: number;
  station: ClimateStation;
  months: SkyMonth[];
  horizon: Horizon | null;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function dayOfYear(ymd: YMD): number {
  return Math.round((Date.UTC(ymd.y, ymd.m - 1, ymd.d) - Date.UTC(ymd.y, 0, 1)) / 86_400_000) + 1;
}

export interface PrepareOptions {
  year: number;
  lat: number;
  lon: number;
  /** 地点の標高[m]（気温を観測所との標高差で補正する） */
  elevation: number;
  station: ClimateStation;
  horizon: Horizon | null;
  /** 1か月計算するごとに呼ぶ（画面を止めないため） */
  onMonth?: (done: number) => Promise<void> | void;
}

export async function prepareSky(o: PrepareOptions): Promise<SkyYear> {
  const months: SkyMonth[] = [];
  const dT = (o.station.elevation - o.elevation) * LAPSE;
  for (let m = 1; m <= 12; m++) {
    months.push(prepareMonth(o, m, dT));
    await o.onMonth?.(m);
  }
  return { year: o.year, lat: o.lat, lon: o.lon, station: o.station, months, horizon: o.horizon };
}

function prepareMonth(o: PrepareOptions, m: number, dT: number): SkyMonth {
  const days = daysInMonth(o.year, m);
  const n = days * STEPS_PER_DAY;
  const alt = new Float32Array(n);
  const az = new Float32Array(n);
  const beamNormal = new Float32Array(n);
  const diffuse = new Float32Array(n);
  const anisotropy = new Float32Array(n);
  const temp = new Float32Array(n);
  const visible = new Uint8Array(n);

  // 1) 太陽の位置と、大気の外の日射量（水平面、1日の合計[Wh/m²]）
  const h0 = new Float64Array(days);
  const noon: number[] = [];
  const halfDay: number[] = [];
  const i0: number[] = [];
  let ymd: YMD = { y: o.year, m, d: 1 };
  for (let d = 0; d < days; d++, ymd = addDays(ymd, 1)) {
    const start = jstMidnight(ymd).getTime();
    const t = flatSunTimes(ymd, o.lat, o.lon);
    noon.push(t.noon.getTime());
    // 日の出の時角[°]（地平線が平らな場合）
    halfDay.push(t.sunrise && t.sunset ? ((t.sunset.getTime() - t.sunrise.getTime()) / 2 / 3_600_000) * 15 : 0);
    i0.push(extraterrestrialNormal(dayOfYear(ymd)));
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const k = d * STEPS_PER_DAY + s;
      const p = sunPosition(new Date(start + (s + 0.5) * STEP_MIN * 60_000), o.lat, o.lon);
      alt[k] = p.alt;
      az[k] = p.az;
      if (p.alt > 0) h0[d] += i0[d] * Math.sin(p.alt * RAD) * STEP_H;
      visible[k] = p.alt > (o.horizon ? Math.max(0, horizonAt(o.horizon, p.az)) : 0) ? 1 : 0;
    }
  }
  const h0Mean = h0.reduce((a, b) => a + b, 0) / days;
  const kt = (o.station.ghi[m - 1] * 1e6) / 3600 / h0Mean; // MJ/m² → Wh/m²
  const ws = halfDay.reduce((a, b) => a + b, 0) / days;
  const fd = monthlyDiffuseFraction(kt, ws);
  const tMax = o.station.tMax[m - 1] + dT;
  const tMin = o.station.tMin[m - 1] + dT;

  // 2) 1日の日射を時刻ごとに配分（晴れ具合は月の中で一定とする）
  const wG = new Float64Array(STEPS_PER_DAY);
  const wD = new Float64Array(STEPS_PER_DAY);
  for (let d = 0; d < days; d++) {
    const hDay = kt * h0[d];
    const hdDay = fd * hDay;
    let sg = 0;
    let sd = 0;
    const dayStart = jstMidnight({ y: o.year, m, d: d + 1 }).getTime();
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const t = dayStart + (s + 0.5) * STEP_MIN * 60_000;
      const omega = ((t - noon[d]) / 3_600_000) * 15;
      wG[s] = globalWeight(omega, halfDay[d]);
      wD[s] = diffuseWeight(omega, halfDay[d]);
      sg += wG[s];
      sd += wD[s];
    }
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const k = d * STEPS_PER_DAY + s;
      const hour = (s + 0.5) * STEP_H;
      // 気温: 最低は日の出ごろ、最高は14時ごろの、なめらかな1日の変化（目安）
      temp[k] = (tMax + tMin) / 2 + ((tMax - tMin) / 2) * Math.cos((2 * Math.PI * (hour - 14)) / 24);
      if (sg <= 0) continue;
      const g = (hDay * wG[s]) / sg / STEP_H; // W/m²
      let dif = sd > 0 ? Math.min(g, (hdDay * wD[s]) / sd / STEP_H) : g;
      const sinA = Math.sin(alt[k] * RAD);
      let bn = 0;
      if (alt[k] > 2) {
        bn = Math.min((g - dif) / sinA, 0.9 * i0[d]);
      } else {
        dif = g; // 太陽がとても低い時間は全部散乱光として扱う（量はわずか）
      }
      beamNormal[k] = bn;
      diffuse[k] = dif;
      anisotropy[k] = bn / i0[d];
    }
  }
  return { month: m, days, kt, diffuseFraction: fd, alt, az, beamNormal, diffuse, anisotropy, temp, visible };
}
