/**
 * オフグリッド（電力会社の電気につながない）の運用シミュレーションと、パネル・蓄電池の規模の目安。
 *
 * 各月の「平均的な天気の1日」をくり返したときの、時刻ごとの発電・消費・蓄電池の出し入れを計算する。
 * 曇りや雨が何日も続く場合は、蓄電池の「自立日数」で備える考え方にする（平均の日だけでは表せないため）。
 */
import { horizonAt, type Horizon } from '../horizon';
import { sunPosition } from '../sun';
import { jstMidnight, type YMD } from '../time';
import type { MonthYield } from './array';
import { STEP_MIN, STEPS_PER_DAY } from './sky';

const STEP_H = STEP_MIN / 60;

/** 1日の使い方（1時間ごとの割合、0時〜23時）。合計で 1 に正規化して使う */
export const LOAD_SHAPES = {
  /** 一日中ほぼ同じ */
  flat: Array(24).fill(1),
  /** 一般的な家庭の目安（朝と夕方〜夜が多い）。推測による形 */
  home: [2.4, 2.1, 2.0, 2.0, 2.0, 2.5, 4.0, 5.5, 5.0, 4.0, 3.5, 4.0, 4.5, 3.5, 3.5, 3.5, 4.0, 5.5, 7.0, 7.5, 7.0, 6.0, 5.0, 3.5],
  /** 昼に多く使う（作業場・昼に家にいる暮らし） */
  daytime: [1.5, 1.5, 1.5, 1.5, 1.5, 2, 3, 5, 7, 8, 8, 8, 8, 8, 8, 7, 6, 5, 4, 3, 2.5, 2, 1.5, 1.5],
} as const;
export type LoadShape = keyof typeof LOAD_SHAPES;

export interface SystemParams {
  /** 1日の平均の電力消費量[kWh/日]（家電が使う交流の量） */
  dailyLoad: number;
  loadShape: LoadShape;
  /** 冬（12〜2月）・夏（6〜8月）の消費の増減[割合、0.2 = 2割増] */
  winterExtra: number;
  summerExtra: number;
  /** 充電コントローラ（MPPT）の効率 */
  chargerEff: number;
  /** インバーター（直流→交流）の効率 */
  inverterEff: number;
  /** 蓄電池の充放電の効率（往復） */
  batteryEff: number;
  /** 蓄電池の使える深さ（リン酸鉄リチウムで 0.8〜0.9 程度） */
  dod: number;
  /** 晴れない日が続いても蓄電池だけで暮らせる日数 */
  autonomyDays: number;
  /** パネル容量の余裕（0.2 = 必要量の2割増し） */
  arrayMargin: number;
}

export const DEFAULT_SYSTEM: SystemParams = {
  dailyLoad: 5,
  loadShape: 'home',
  winterExtra: 0,
  summerExtra: 0,
  chargerEff: 0.97,
  inverterEff: 0.93,
  batteryEff: 0.95,
  dod: 0.9,
  autonomyDays: 2,
  arrayMargin: 0.2,
};

/** その月の1日の消費量[kWh/日] */
export function monthLoad(p: SystemParams, month: number): number {
  const f = month === 12 || month <= 2 ? 1 + p.winterExtra : month >= 6 && month <= 8 ? 1 + p.summerExtra : 1;
  return p.dailyLoad * f;
}

/** 時刻ごとの消費[kW]（交流） */
export function loadProfile(dailyKWh: number, shape: LoadShape): Float64Array {
  const w = LOAD_SHAPES[shape];
  const sum = w.reduce((a: number, b: number) => a + b, 0);
  const out = new Float64Array(STEPS_PER_DAY);
  for (let s = 0; s < STEPS_PER_DAY; s++) out[s] = (dailyKWh * w[Math.floor((s * STEP_MIN) / 60)]) / sum;
  return out;
}

export interface DayResult {
  /** 発電量（パネルの直流出力）[kWh] */
  generation: number;
  /** 消費量（交流）[kWh] */
  load: number;
  /** 太陽光で直接まかなえた量（交流）[kWh] */
  direct: number;
  /** 蓄電池から出した量（交流）[kWh] */
  fromBattery: number;
  /** 足りなかった量（交流、発電機などで補う）[kWh] */
  shortfall: number;
  /** 使い切れずに余った発電（直流）[kWh]（蓄電池が満タン） */
  surplus: number;
  /** 蓄電池から出した量（直流、1晩でいちばん減った量）[kWh] */
  batteryDraw: number;
  /** 時刻ごとの蓄電池の残り[kWh]（3日目） */
  soc: Float64Array;
}

/**
 * 平均の1日を3日くり返して、3日目の収支を返す（初日は満充電から始める）。
 * capacity: 蓄電池の使える容量[kWh]（直流）。Infinity なら容量の制限なし。
 */
export function simulateDay(y: MonthYield, kWp: number, load: number, p: SystemParams, capacity: number): DayResult {
  const lp = loadProfile(load, p.loadShape);
  let soc = Number.isFinite(capacity) ? capacity : 0;
  const socLog = new Float64Array(STEPS_PER_DAY);
  let r: Omit<DayResult, 'soc'> = { generation: 0, load: 0, direct: 0, fromBattery: 0, shortfall: 0, surplus: 0, batteryDraw: 0 };
  let runMax = soc;
  for (let day = 0; day < 3; day++) {
    r = { generation: 0, load: 0, direct: 0, fromBattery: 0, shortfall: 0, surplus: 0, batteryDraw: 0 };
    let drawdown = 0;
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const pv = kWp * y.profile[s] * p.chargerEff * STEP_H; // 直流側に届く量[kWh]
      const needDc = (lp[s] * STEP_H) / p.inverterEff; // 消費をまかなうのに必要な直流[kWh]
      r.generation += kWp * y.profile[s] * STEP_H;
      r.load += lp[s] * STEP_H;
      const direct = Math.min(pv, needDc);
      r.direct += direct * p.inverterEff;
      let extra = pv - direct;
      let lack = needDc - direct;
      if (extra > 0) {
        const room = Number.isFinite(capacity) ? capacity - soc : Infinity;
        const charge = Math.min(extra * Math.sqrt(p.batteryEff), room);
        soc += charge;
        extra -= charge / Math.sqrt(p.batteryEff);
        r.surplus += extra / p.chargerEff;
      }
      if (lack > 0) {
        const avail = Number.isFinite(capacity) ? soc * Math.sqrt(p.batteryEff) : Infinity;
        const give = Math.min(lack, avail);
        soc -= give / Math.sqrt(p.batteryEff);
        r.fromBattery += give * p.inverterEff;
        lack -= give;
        r.shortfall += lack * p.inverterEff;
      }
      // 満充電に近いところからどれだけ減ったか（夜に蓄電池から出す量）
      runMax = Math.max(runMax, soc);
      drawdown = Math.max(drawdown, runMax - soc);
      socLog[s] = soc;
    }
    r.batteryDraw = drawdown;
  }
  return { ...r, soc: socLog };
}

/**
 * 1日の平均で、発電（蓄電池経由も含む）が消費を上回るか。蓄電池の容量は十分あるとした収支。
 * 返り値: 昼に貯められる量 − 夜などに蓄電池から出す必要のある量（直流）[kWh]。0以上なら足りる
 */
export function dayBalance(y: MonthYield, kWp: number, load: number, p: SystemParams): number {
  const lp = loadProfile(load, p.loadShape);
  let stored = 0;
  let need = 0;
  for (let s = 0; s < STEPS_PER_DAY; s++) {
    const pv = kWp * y.profile[s] * p.chargerEff * STEP_H;
    const needDc = (lp[s] * STEP_H) / p.inverterEff;
    const direct = Math.min(pv, needDc);
    stored += (pv - direct) * p.batteryEff;
    need += needDc - direct;
  }
  return stored - need;
}

/** その月を平均の天気でまかなうのに必要なパネル容量[kWp]（余裕なし） */
export function requiredKWp(y: MonthYield, load: number, p: SystemParams): number {
  if (load <= 0) return 0;
  if (y.dailyKWhPerKWp <= 1e-6) return Infinity;
  let lo = 0;
  let hi = (load / y.dailyKWhPerKWp) * 3 + 0.1;
  if (dayBalance(y, hi, load, p) < 0) return Infinity;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (dayBalance(y, mid, load, p) >= 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** 1年の合計で発電と消費が釣り合うパネル容量[kWp]（季節をまたいで貯められるとした理論値） */
export function annualKWp(ys: MonthYield[], p: SystemParams): number {
  const total = (kWp: number) => ys.reduce((a, y) => a + y.days * dayBalance(y, kWp, monthLoad(p, y.month), p), 0);
  let lo = 0;
  let hi = 1000;
  if (total(hi) < 0) return Infinity;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (total(mid) >= 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

export interface Sizing {
  /** 年間の合計で釣り合う容量[kWp] */
  annual: number;
  /** 夏（6〜8月）の各月をまかなえる容量 */
  summer: number;
  /** 冬（12〜2月）の各月をまかなえる容量 */
  winter: number;
  /** 一年中まかなえる容量（いちばん厳しい月） */
  allYear: number;
  worstMonth: number;
  /** おすすめの容量（いちばん厳しい月 × (1 + 余裕)） */
  recommended: number;
}

export function sizeArray(ys: MonthYield[], p: SystemParams): Sizing {
  const req = ys.map((y) => requiredKWp(y, monthLoad(p, y.month), p));
  const maxOf = (months: number[]) => Math.max(...months.map((m) => req[m - 1]));
  let worst = 1;
  req.forEach((v, i) => {
    if (v > req[worst - 1]) worst = i + 1;
  });
  const allYear = req[worst - 1];
  return {
    annual: annualKWp(ys, p),
    summer: maxOf([6, 7, 8]),
    winter: maxOf([12, 1, 2]),
    allYear,
    worstMonth: worst,
    recommended: allYear * (1 + p.arrayMargin),
  };
}

export interface BatterySizing {
  /** 1晩に蓄電池から出す量（いちばん多い月、直流）[kWh] */
  nightly: number;
  /** 自立日数ぶんの量（直流）[kWh] */
  autonomy: number;
  /** 必要な使える容量[kWh] */
  usable: number;
  /** 蓄電池の定格容量[kWh]（使える深さで割り戻す） */
  nominal: number;
}

export function sizeBattery(ys: MonthYield[], kWp: number, p: SystemParams): BatterySizing {
  let nightly = 0;
  let maxLoad = 0;
  for (const y of ys) {
    const load = monthLoad(p, y.month);
    maxLoad = Math.max(maxLoad, load);
    nightly = Math.max(nightly, simulateDay(y, kWp, load, p, Infinity).batteryDraw);
  }
  const autonomy = (maxLoad / p.inverterEff) * p.autonomyDays;
  const usable = Math.max(nightly, autonomy);
  return { nightly, autonomy, usable, nominal: usable / p.dod };
}

export interface MonthRun extends DayResult {
  month: number;
  days: number;
}

/** 決めたパネル容量・蓄電池で各月を運用した結果（平均の天気の日） */
export function runYear(ys: MonthYield[], kWp: number, batteryUsable: number, p: SystemParams): MonthRun[] {
  return ys.map((y) => ({ month: y.month, days: y.days, ...simulateDay(y, kWp, monthLoad(p, y.month), p, batteryUsable) }));
}

/** 季節ごとの合計（1日平均） */
export function seasonAverage(runs: MonthRun[], months: number[]) {
  const sel = runs.filter((r) => months.includes(r.month));
  const days = sel.reduce((a, r) => a + r.days, 0);
  const avg = (f: (r: MonthRun) => number) => sel.reduce((a, r) => a + f(r) * r.days, 0) / days;
  return {
    days,
    generation: avg((r) => r.generation),
    load: avg((r) => r.load),
    shortfall: avg((r) => r.shortfall),
    surplus: avg((r) => r.surplus),
    /** 自給率（消費のうち太陽光でまかなえた割合） */
    selfSufficiency: 1 - avg((r) => r.shortfall) / Math.max(1e-9, avg((r) => r.load)),
  };
}

/**
 * 地面に何列も並べるときの列の間隔（前の列の影が後ろの列にかからない距離）。
 * 冬至の fromHour〜toHour 時に、太陽が山より上に出ている時間だけを考える。
 * slopeLength: パネルの傾斜方向の長さ[m]。返り値: 列の前端から次の列の前端までの距離[m]
 */
export function rowPitch(
  sun: Array<{ hour: number; alt: number; az: number; visible: boolean }>,
  tilt: number,
  panelAz: number,
  slopeLength: number,
  fromHour = 9,
  toHour = 15,
): { pitch: number; shadow: number } {
  const RAD = Math.PI / 180;
  const rise = slopeLength * Math.sin(tilt * RAD);
  const base = slopeLength * Math.cos(tilt * RAD);
  let shadow = 0;
  for (const s of sun) {
    if (s.hour < fromHour || s.hour > toHour || !s.visible || s.alt <= 0.5) continue;
    const along = Math.cos((s.az - panelAz) * RAD);
    if (along <= 0) continue;
    shadow = Math.max(shadow, (rise * along) / Math.tan(s.alt * RAD));
  }
  return { pitch: base + shadow, shadow };
}

/** 列の間隔の計算用: その日の太陽の位置（10分ごと）と、山より上に出ているか */
export function daySunSamples(
  ymd: YMD,
  lat: number,
  lon: number,
  horizon: Horizon | null,
): Array<{ hour: number; alt: number; az: number; visible: boolean }> {
  const start = jstMidnight(ymd).getTime();
  const out: Array<{ hour: number; alt: number; az: number; visible: boolean }> = [];
  for (let m = 0; m <= 24 * 60; m += 10) {
    const p = sunPosition(new Date(start + m * 60_000), lat, lon);
    out.push({ hour: m / 60, alt: p.alt, az: p.az, visible: p.alt > (horizon ? Math.max(0, horizonAt(horizon, p.az)) : 0) });
  }
  return out;
}
