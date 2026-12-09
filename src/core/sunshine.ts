import { horizonAt, type Horizon } from './horizon';
import { flatSunTimes, sunPosition } from './sun';
import { jstMidnight, type YMD } from './time';

/**
 * 日照の判定。太陽の上端（見かけの高度 + 視半径0.27°）が、その方位の地形の地平線より上なら「日が当たる」。
 * 上端を使うのは、平地の日の出・日の入りの定義（上端が地平線に接する時刻）とそろえるため。
 */
export const SUN_SEMI_DIAMETER = 0.27;

export interface SunshineInterval { start: Date; end: Date }

export interface DaySunshine {
  /** 平らな地平線での日の出・日の入り（標高0m） */
  flatSunrise: Date | null;
  flatSunset: Date | null;
  flatMinutes: number;
  /** 地形を考慮した日照の区間（山の陰に一度入って再び出る場合は複数） */
  intervals: SunshineInterval[];
  /** 最初に日が差す時刻・最後に山に隠れる時刻 */
  firstLight: Date | null;
  lastLight: Date | null;
  minutes: number;
}

/** 地形を考慮した日照（stepMin 分刻み） */
export function daySunshine(ymd: YMD, lat: number, lon: number, horizon: Horizon | null, stepMin = 1): DaySunshine {
  const flat = flatSunTimes(ymd, lat, lon);
  const flatMinutes = flat.sunrise && flat.sunset ? Math.round((flat.sunset.getTime() - flat.sunrise.getTime()) / 60_000) : 0;
  const start = jstMidnight(ymd).getTime();
  const isLit = (ms: number) => {
    const p = sunPosition(new Date(ms), lat, lon);
    return p.alt + SUN_SEMI_DIAMETER > (horizon ? horizonAt(horizon, p.az) : 0);
  };
  /** 日照の切り替わり時刻を二分法で1秒程度まで詰める */
  const edge = (a: number, b: number, litAtB: boolean) => {
    for (let i = 0; i < 7; i++) {
      const m = (a + b) / 2;
      if (isLit(m) === litAtB) b = m;
      else a = m;
    }
    return b;
  };
  const intervals: SunshineInterval[] = [];
  let cur: number | null = null;
  let prevT = start;
  let prevLit = isLit(start);
  if (prevLit) cur = start;
  for (let m = stepMin; m <= 24 * 60; m += stepMin) {
    const t = start + m * 60_000;
    const lit = isLit(t);
    if (lit && !prevLit) cur = edge(prevT, t, true);
    else if (!lit && prevLit && cur !== null) {
      intervals.push({ start: new Date(cur), end: new Date(edge(prevT, t, false)) });
      cur = null;
    }
    prevT = t;
    prevLit = lit;
  }
  if (cur !== null) intervals.push({ start: new Date(cur), end: new Date(start + 24 * 3_600_000) });
  const minutes = Math.round(intervals.reduce((sum, iv) => sum + iv.end.getTime() - iv.start.getTime(), 0) / 60_000);
  return {
    flatSunrise: flat.sunrise,
    flatSunset: flat.sunset,
    flatMinutes,
    intervals,
    firstLight: intervals[0]?.start ?? null,
    lastLight: intervals.at(-1)?.end ?? null,
    minutes,
  };
}

export function formatMinutes(min: number): string {
  return `${Math.floor(min / 60)}時間${String(min % 60).padStart(2, '0')}分`;
}
