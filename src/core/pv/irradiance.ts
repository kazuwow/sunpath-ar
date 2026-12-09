/**
 * 日射の計算（気象条件・地形・パネルの向き）。DOM なし、単体テストあり。
 *
 * 考え方
 * 1. 気象台の「全天日射量の月平均」（雲の影響込み、山に遮られない平地の値）を、
 *    大気の外の日射量との比（晴れ具合、KT）にする。
 * 2. 散乱光の割合を KT から推定する（Erbs ほか 1982 の月平均の式）。
 * 3. 1日の日射を時刻ごとに配分する（全天: Collares-Pereira & Rabl 1979、散乱: Liu & Jordan 1960）。
 * 4. 直達光は「太陽の中心が山の稜線より上にあるときだけ」届くとする。
 *    散乱光は空の見え方（山で隠れた空の分だけ減る）で減らす。
 * 5. 傾けたパネルへの日射は Hay-Davies モデル（太陽のまわりの明るい空は直達光と同じく山で遮られる）。
 */
import { horizonAt, type Horizon } from '../horizon';

/** 太陽定数[W/m²] */
export const SOLAR_CONSTANT = 1361;
const RAD = Math.PI / 180;

/** 大気の外の法線面日射[W/m²]（地球と太陽の距離の変化込み） */
export function extraterrestrialNormal(dayOfYear: number): number {
  return SOLAR_CONSTANT * (1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365));
}

/**
 * 月平均の散乱比 Hd/H（Erbs, Klein & Duffie 1982、月平均の式）。
 * KT: 月平均の晴れ具合（全天日射量 / 大気外の日射量）、ωs: 日の入りの時角[°]
 */
export function monthlyDiffuseFraction(kt: number, sunsetHourAngleDeg: number): number {
  const k = Math.min(0.8, Math.max(0.3, kt));
  const f =
    sunsetHourAngleDeg <= 81.4
      ? 1.391 - 3.56 * k + 4.189 * k * k - 2.137 * k ** 3
      : 1.311 - 3.022 * k + 3.427 * k * k - 1.821 * k ** 3;
  return Math.min(1, Math.max(0.1, f));
}

/** 時角 ω の時刻の全天日射の配分の重み（Collares-Pereira & Rabl 1979、定数倍は後で正規化する） */
export function globalWeight(omegaDeg: number, sunsetDeg: number): number {
  const c = Math.cos(omegaDeg * RAD) - Math.cos(sunsetDeg * RAD);
  if (c <= 0) return 0;
  const a = 0.409 + 0.5016 * Math.sin((sunsetDeg - 60) * RAD);
  const b = 0.6609 - 0.4767 * Math.sin((sunsetDeg - 60) * RAD);
  return (a + b * Math.cos(omegaDeg * RAD)) * c;
}

/** 時角 ω の時刻の散乱日射の配分の重み（Liu & Jordan 1960） */
export function diffuseWeight(omegaDeg: number, sunsetDeg: number): number {
  return Math.max(0, Math.cos(omegaDeg * RAD) - Math.cos(sunsetDeg * RAD));
}

/** パネルの法線と方向（高度 alt・方位 az）のなす角の余弦。tilt: 傾き[°]、panelAz: パネルの向き[°]（北0°・時計回り、南=180） */
export function cosIncidence(alt: number, az: number, tilt: number, panelAz: number): number {
  return Math.sin(alt * RAD) * Math.cos(tilt * RAD) + Math.cos(alt * RAD) * Math.sin(tilt * RAD) * Math.cos((az - panelAz) * RAD);
}

/**
 * 空の見え方（天空率）。散乱光が空のどこからも同じ明るさで来るとしたとき、
 * 山に遮られずパネルに届く割合。山がなく水平なら 1、垂直なら 0.5。
 * 山がない場合の傾斜面は (1 + cos tilt) / 2 になる。
 */
export function skyViewFactor(horizon: Horizon | null, tilt: number, panelAz: number, azStep = 2, elStep = 1): number {
  let sum = 0;
  for (let az = azStep / 2; az < 360; az += azStep) {
    const h = horizon ? Math.max(0, horizonAt(horizon, az)) : 0;
    for (let e = elStep / 2; e < 90; e += elStep) {
      if (e < h) continue;
      const c = cosIncidence(e, az, tilt, panelAz);
      if (c > 0) sum += c * Math.cos(e * RAD);
    }
  }
  return (sum * azStep * RAD * elStep * RAD) / Math.PI;
}
