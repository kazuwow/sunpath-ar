/** 日本標準時（UTC+9）固定で日付を扱う。端末のタイムゾーン設定に左右されないようにする */
export const JST_OFFSET_MIN = 540;
const JST_MS = JST_OFFSET_MIN * 60_000;

export interface YMD { y: number; m: number; d: number }

/** JST の y/m/d 0:00 の時刻 */
export function jstMidnight({ y, m, d }: YMD): Date {
  return new Date(Date.UTC(y, m - 1, d) - JST_MS);
}

/** 時刻 → JST の年月日 */
export function toJstYmd(date: Date): YMD {
  const t = new Date(date.getTime() + JST_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** 時刻 → JST の「時:分」 */
export function formatJstHm(date: Date | null): string {
  if (!date) return '—';
  const t = new Date(date.getTime() + JST_MS + 30_000); // 秒を四捨五入
  return `${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}

/** 時刻 → JST の時（小数、0〜24） */
export function jstHours(date: Date): number {
  return (((date.getTime() + JST_MS) / 3_600_000) % 24 + 24) % 24;
}

export function formatYmd({ y, m, d }: YMD): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseYmd(s: string): YMD | null {
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return r ? { y: Number(r[1]), m: Number(r[2]), d: Number(r[3]) } : null;
}

export function addDays(ymd: YMD, days: number): YMD {
  const t = new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
