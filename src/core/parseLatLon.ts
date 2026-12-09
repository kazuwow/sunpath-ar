/**
 * 貼り付けた文字から緯度・経度を読み取る。対応する形:
 *   (36.1729215, 139.0495197)        … iPhone の Google マップで「座標をコピー」
 *   36.1729215, 139.0495197 / 36.17 139.04
 *   36°10'22.5"N 139°02'58.3"E        … Google マップの度分秒表記
 *   https://www.google.com/maps/@36.17,139.04,15z / ...?q=36.17,139.04 / ...!3d36.17!4d139.04
 *   https://maps.gsi.go.jp/#15/36.17/139.04/  … 地理院地図
 * 日本付近で使う前提で、緯度・経度の順番が逆でも（経度 > 90）入れ替えて受け付ける。
 */
export interface LatLon { lat: number; lon: number }

const valid = (lat: number, lon: number): LatLon | null =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;

export function parseLatLon(input: string): LatLon | null {
  // 全角の数字・記号を半角にそろえる
  const text = input
    .trim()
    .replace(/[０-９．，－＋]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[、　]/g, ' ')
    .replace(/北緯/g, 'N').replace(/南緯/g, 'S').replace(/東経/g, 'E').replace(/西経/g, 'W');
  if (!text) return null;

  // Google マップの URL（場所ページの !3d緯度!4d経度 を最優先）
  let m = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text);
  if (m) return valid(Number(m[1]), Number(m[2]));
  m = /[?&](?:q|query|ll|center|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i.exec(text);
  if (m) return valid(Number(m[1]), Number(m[2]));
  m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(text);
  if (m) return valid(Number(m[1]), Number(m[2]));
  // 地理院地図の URL: #ズーム/緯度/経度
  m = /#\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/.exec(text);
  if (m) return valid(Number(m[1]), Number(m[2]));

  // 度分秒: 36°10'22.5"N 139°02'58.3"E（N/S/E/W は前後どちらでも）
  const dms = [...text.matchAll(/([NSEW北南東西])?\s*(\d+(?:\.\d+)?)\s*[°度]\s*(?:(\d+(?:\.\d+)?)\s*['′’分])?\s*(?:(\d+(?:\.\d+)?)\s*(?:["″”]|''|秒))?\s*([NSEW北南東西])?/gi)];
  if (dms.length >= 2) {
    const toDeg = (g: RegExpMatchArray) => {
      const v = Number(g[2]) + Number(g[3] ?? 0) / 60 + Number(g[4] ?? 0) / 3600;
      const hemi = (g[1] ?? g[5] ?? '').toUpperCase();
      return /[SW南西]/.test(hemi) ? -v : v;
    };
    const a = toDeg(dms[0]);
    const b = toDeg(dms[1]);
    const hemiA = (dms[0][1] ?? dms[0][5] ?? '').toUpperCase();
    // 「E 139° N 36°」のように経度が先なら入れ替える
    return /[EW東西]/.test(hemiA) ? valid(b, a) : orderGuess(a, b);
  }

  // 数値2つ（カッコやカンマ、空白区切り）
  const nums = text.match(/-?\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 2) return orderGuess(Number(nums[0]), Number(nums[1]));
  return null;
}

/** 経度が先に書かれている（1つ目が90を超える）ときは入れ替える */
function orderGuess(a: number, b: number): LatLon | null {
  if (Math.abs(a) > 90 && Math.abs(b) <= 90) return valid(b, a);
  return valid(a, b);
}
