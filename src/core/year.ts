import type { Horizon } from './horizon';
import { daySunshine, type DaySunshine } from './sunshine';
import { addDays, type YMD } from './time';

export interface YearDay { ymd: YMD; s: DaySunshine }

/** その年の全日の日照。重い計算なので、chunk 日ごとに onChunk を呼んで画面を止めないようにできる */
export async function yearSunshine(
  year: number,
  lat: number,
  lon: number,
  horizon: Horizon | null,
  opts: { stepMin?: number; onChunk?: (done: number) => Promise<void> | void; chunk?: number } = {},
): Promise<YearDay[]> {
  const out: YearDay[] = [];
  const chunk = opts.chunk ?? 15;
  for (let ymd: YMD = { y: year, m: 1, d: 1 }; ymd.y === year; ymd = addDays(ymd, 1)) {
    out.push({ ymd, s: daySunshine(ymd, lat, lon, horizon, opts.stepMin ?? 2) });
    if (out.length % chunk === 0) await opts.onChunk?.(out.length);
  }
  return out;
}
