/**
 * 地形の地平線（各方位で見上げる最大の仰角）を求める。
 * 標高の読み取りは外から渡す関数（sampler）に任せ、ここは計算だけにする（単体テストできるように）。
 *
 * 仰角 θ = atan((h - h0 - eye - (1 - k) d² / 2R) / d)
 *   h: 地点の標高, h0: 観測点の標高, eye: 目線の高さ, d: 距離
 *   (1 - k) d² / 2R: 地球の丸みで見かけの高さが下がる量（k は大気差の係数）
 */
export const EARTH_RADIUS = 6_371_000;

export interface DistanceBand {
  /** この帯の終わりの距離[m] */
  until: number;
  /** サンプル間隔[m] */
  step: number;
}

export interface HorizonOptions {
  lat: number;
  lon: number;
  /** 観測点の地面の標高[m] */
  groundElevation: number;
  /** 目線の高さ[m] */
  eyeHeight?: number;
  /** 大気差の係数 */
  k?: number;
  /** 方位の刻み[°] */
  azStep?: number;
  /**
   * 最初のサンプル距離[m]。これより近い地面は見ない。
   * 足元の数十m は GPS の誤差（±10〜20m）や盛土・段差の影響が大きく、山の稜線ではないため。
   * 近くの木や建物、段差はフェーズ2の「稜線なぞり」で扱う。
   */
  minDistance?: number;
  bands?: DistanceBand[];
  /** 標高を返す関数。データがなければ NaN。distance は帯の切り替えに使う */
  sampler: (lat: number, lon: number, distance: number) => number;
}

export interface Horizon {
  azStep: number;
  /** 各方位の地平線仰角[°]。index = 方位 / azStep */
  elevation: Float32Array;
  /** その仰角をつくった地点までの距離[m] */
  distance: Float32Array;
}

export const DEFAULT_MIN_DISTANCE = 100;

export const DEFAULT_BANDS: DistanceBand[] = [
  { until: 3_000, step: 10 },
  { until: 10_000, step: 30 },
  { until: 25_000, step: 120 },
];

/** 観測点から方位 az[°]・距離 d[m] の地点（球面） */
export function destination(lat: number, lon: number, azDeg: number, d: number): { lat: number; lon: number } {
  const φ1 = (lat * Math.PI) / 180;
  const λ1 = (lon * Math.PI) / 180;
  const θ = (azDeg * Math.PI) / 180;
  const δ = d / EARTH_RADIUS;
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: (φ2 * 180) / Math.PI, lon: (λ2 * 180) / Math.PI };
}

/** 2地点間の距離[m]と方位[°]（球面） */
export function distanceAndAzimuth(lat1: number, lon1: number, lat2: number, lon2: number): { distance: number; azimuth: number } {
  const φ1 = (lat1 * Math.PI) / 180, φ2 = (lat2 * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin((φ2 - φ1) / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  const distance = 2 * EARTH_RADIUS * Math.asin(Math.sqrt(a));
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return { distance, azimuth: (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360 };
}

/** 地点の見かけの仰角[°]（地球の丸みと大気差込み） */
export function apparentElevation(h: number, observerEye: number, d: number, k = 0.13): number {
  const drop = ((1 - k) * d * d) / (2 * EARTH_RADIUS);
  return (Math.atan((h - observerEye - drop) / d) * 180) / Math.PI;
}

export function computeHorizon(o: HorizonOptions): Horizon {
  const azStep = o.azStep ?? 0.5;
  const k = o.k ?? 0.13;
  const eye = o.groundElevation + (o.eyeHeight ?? 1.5);
  const bands = o.bands ?? DEFAULT_BANDS;
  const n = Math.round(360 / azStep);
  const elevation = new Float32Array(n).fill(-90);
  const distance = new Float32Array(n);

  // 距離の並びは全方位で共通なので先に作る
  const dists: number[] = [];
  let d = o.minDistance ?? DEFAULT_MIN_DISTANCE;
  for (const b of bands) {
    while (d <= b.until) {
      dists.push(d);
      d += b.step;
    }
  }
  const dropFactor = (1 - k) / (2 * EARTH_RADIUS);

  for (let i = 0; i < n; i++) {
    const az = i * azStep;
    let best = -Infinity;
    let bestD = 0;
    for (const dist of dists) {
      const p = destination(o.lat, o.lon, az, dist);
      const h = o.sampler(p.lat, p.lon, dist);
      if (!Number.isFinite(h)) continue;
      // atan は単調なので、比較は tan のままで行い最後に角度へ直す
      const t = (h - eye - dropFactor * dist * dist) / dist;
      if (t > best) {
        best = t;
        bestD = dist;
      }
    }
    elevation[i] = best === -Infinity ? 0 : (Math.atan(best) * 180) / Math.PI;
    distance[i] = bestD;
  }
  return { azStep, elevation, distance };
}

/** 任意の方位の地平線仰角（隣の方位との線形補間） */
export function horizonAt(h: Horizon, azDeg: number): number {
  const n = h.elevation.length;
  const x = ((((azDeg % 360) + 360) % 360) / h.azStep);
  const i0 = Math.floor(x) % n;
  const i1 = (i0 + 1) % n;
  const f = x - Math.floor(x);
  return h.elevation[i0] * (1 - f) + h.elevation[i1] * f;
}
