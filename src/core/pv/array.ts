/**
 * パネル 1kW あたりの発電量（月ごと・時刻ごと）。パネルの向き・温度・損失を考える。
 */
import { cosIncidence, skyViewFactor } from './irradiance';
import { STEP_MIN, STEPS_PER_DAY, type SkyYear } from './sky';

const RAD = Math.PI / 180;
const STEP_H = STEP_MIN / 60;

export interface ArrayParams {
  /** パネルの傾き[°]（0=水平） */
  tilt: number;
  /** パネルの向き[°]（北0°・時計回り、真南=180） */
  azimuth: number;
  /** 温度係数[1/℃]（結晶シリコンで -0.0035 前後） */
  tempCoeff: number;
  /** 公称動作セル温度[℃]（NOCT） */
  noct: number;
  /** その他の損失（汚れ・配線・ばらつき・経年など）[0〜1] */
  otherLoss: number;
  /** 地面の反射率（草地 0.2、雪 0.6 前後） */
  albedo: number;
}

export const DEFAULT_ARRAY: ArrayParams = { tilt: 30, azimuth: 180, tempCoeff: -0.0035, noct: 45, otherLoss: 0.1, albedo: 0.2 };

export interface MonthYield {
  month: number;
  days: number;
  /** 1日の平均の発電量の時刻変化[kW/kWp]（STEPS_PER_DAY 個、0:00から STEP_MIN 分刻み） */
  profile: Float64Array;
  /** パネル 1kW あたりの1日平均の発電量[kWh/kWp/日] */
  dailyKWhPerKWp: number;
  /** パネル面の日射量 1日平均[kWh/m²] */
  poaDaily: number;
  /** その地点の水平面の日射量 1日平均[kWh/m²]（山の遮りを含む） */
  siteGhiDaily: number;
  /** 観測所の全天日射量 1日平均[kWh/m²] */
  stationGhiDaily: number;
  /** 直達光が当たる時間 1日平均[時間]（太陽が山より上・パネルの表側） */
  sunHours: number;
}

/**
 * 月ごとの発電量。terrain=false なら山がない（地平線が平ら）として計算する（山の影響を比べるため）。
 */
export function monthlyYield(sky: SkyYear, p: ArrayParams, terrain = true): MonthYield[] {
  const horizon = terrain ? sky.horizon : null;
  const svfTilt = skyViewFactor(horizon, p.tilt, p.azimuth);
  const svfH = skyViewFactor(horizon, 0, 0);
  const groundView = (1 - Math.cos(p.tilt * RAD)) / 2;
  const out: MonthYield[] = [];
  for (const mo of sky.months) {
    const profile = new Float64Array(STEPS_PER_DAY);
    let poaSum = 0;
    let ghiSum = 0;
    let sunSteps = 0;
    for (let d = 0; d < mo.days; d++) {
      for (let s = 0; s < STEPS_PER_DAY; s++) {
        const k = d * STEPS_PER_DAY + s;
        const dif = mo.diffuse[k];
        const bn = mo.beamNormal[k];
        if (dif <= 0 && bn <= 0) continue;
        const alt = mo.alt[k];
        const vis = terrain ? mo.visible[k] : alt > 0 ? 1 : 0;
        const ai = mo.anisotropy[k];
        const sinA = Math.sin(alt * RAD);
        const cosT = Math.max(0, cosIncidence(alt, mo.az[k], p.tilt, p.azimuth));
        // 直達光と、太陽のまわりの明るい空（Hay-Davies）は山に隠れると届かない
        const beam = vis * bn * cosT;
        const circum = vis * dif * ai * (cosT / Math.max(sinA, 0.087));
        const iso = dif * (1 - ai) * svfTilt;
        const ghiSite = vis * bn * Math.max(0, sinA) + dif * ((1 - ai) * svfH + vis * ai);
        const ground = p.albedo * ghiSite * groundView;
        const poa = beam + circum + iso + ground;
        if (vis && cosT > 0 && bn > 0) sunSteps++;
        poaSum += poa;
        ghiSum += ghiSite;
        // セル温度（NOCT の簡易式）と温度による出力の変化
        const tc = mo.temp[k] + (poa / 800) * (p.noct - 20);
        const kw = (poa / 1000) * (1 + p.tempCoeff * (tc - 25)) * (1 - p.otherLoss);
        profile[s] += Math.max(0, kw);
      }
    }
    for (let s = 0; s < STEPS_PER_DAY; s++) profile[s] /= mo.days;
    const dailyKWhPerKWp = profile.reduce((a, b) => a + b, 0) * STEP_H;
    out.push({
      month: mo.month,
      days: mo.days,
      profile,
      dailyKWhPerKWp,
      poaDaily: (poaSum * STEP_H) / 1000 / mo.days,
      siteGhiDaily: (ghiSum * STEP_H) / 1000 / mo.days,
      stationGhiDaily: sky.station.ghi[mo.month - 1] / 3.6,
      sunHours: (sunSteps * STEP_H) / mo.days,
    });
  }
  return out;
}

/**
 * おすすめの傾き・向きを探す。
 * annual: 1年の発電量が最大になる傾き。winter: いちばん発電の少ない月（消費の季節差で割った値）が最大になる傾き（オフグリッド向き）。
 * loadFactor: 月ごとの消費の倍率（1〜12月）
 */
export function bestOrientation(sky: SkyYear, base: ArrayParams, loadFactor: number[]): { annualTilt: number; winterTilt: number; winterAzimuth: number } {
  let annualTilt = 0, bestAnnual = -1;
  let winterTilt = 0, bestWinter = -1;
  const worstRatio = (ys: MonthYield[]) => Math.min(...ys.map((y) => y.dailyKWhPerKWp / loadFactor[y.month - 1]));
  for (let tilt = 0; tilt <= 80; tilt += 5) {
    const ys = monthlyYield(sky, { ...base, tilt });
    const annual = ys.reduce((a, y) => a + y.days * y.dailyKWhPerKWp, 0);
    if (annual > bestAnnual) { bestAnnual = annual; annualTilt = tilt; }
    const w = worstRatio(ys);
    if (w > bestWinter) { bestWinter = w; winterTilt = tilt; }
  }
  let winterAzimuth = base.azimuth, bestAz = -1;
  for (let az = 120; az <= 240; az += 10) {
    const w = worstRatio(monthlyYield(sky, { ...base, tilt: winterTilt, azimuth: az }));
    if (w > bestAz) { bestAz = w; winterAzimuth = az; }
  }
  return { annualTilt, winterTilt, winterAzimuth };
}
