import { decodeTile } from '../core/demDecode';
import { decodePng } from '../core/pngDecode';

/** 地理院 標高タイルの種類（精度の高い順に試す） */
export interface DemSource {
  id: string;
  label: string;
  /** PNG タイルのパス名 */
  path: string;
  maxZoom: number;
}

export const GSI_BASE = 'https://cyberjapandata.gsi.go.jp/xyz';

export const DEM_SOURCES: DemSource[] = [
  { id: 'dem5a', label: 'DEM5A（5m・航空レーザ）', path: 'dem5a_png', maxZoom: 15 },
  { id: 'dem5b', label: 'DEM5B（5m・写真測量）', path: 'dem5b_png', maxZoom: 15 },
  { id: 'dem5c', label: 'DEM5C（5m・写真測量）', path: 'dem5c_png', maxZoom: 15 },
  { id: 'dem10b', label: 'DEM10B（10m・等高線）', path: 'dem_png', maxZoom: 14 },
  { id: 'demgm', label: 'DEMGM（約500m・全球）', path: 'demgm_png', maxZoom: 8 },
];

export function tileUrl(src: DemSource, z: number, x: number, y: number): string {
  return `${GSI_BASE}/${src.path}/${z}/${x}/${y}.png`;
}

export type FetchOutcome =
  | { kind: 'ok'; heights: Float32Array; rgba: Uint8ClampedArray }
  | { kind: 'not-found'; status: number }
  | { kind: 'cors-blocked' }
  | { kind: 'network-error'; message: string };

export type Decoder = 'js' | 'canvas';

/**
 * PNG タイルを取得して標高配列にする。
 * 既定は canvas を使わない自前デコード（ブラウザの色管理で画素値が変わるのを避ける）。
 * 'canvas' は診断での比較用。
 */
export async function fetchDemTile(url: string, decoder: Decoder = 'js'): Promise<FetchOutcome> {
  let res: Response;
  try {
    res = await fetch(url, { mode: 'cors' });
  } catch (e) {
    // CORS で拒否されたのか、そもそも届かないのかを no-cors で切り分ける
    try {
      await fetch(url, { mode: 'no-cors' });
      return { kind: 'cors-blocked' };
    } catch {
      return { kind: 'network-error', message: String(e) };
    }
  }
  if (!res.ok) return { kind: 'not-found', status: res.status };
  const blob = await res.blob();
  const rgba = decoder === 'js' ? (await decodePng(await blob.arrayBuffer())).rgba : await blobToRgba(blob);
  return { kind: 'ok', heights: decodeTile(rgba, 256), rgba };
}

async function blobToRgba(blob: Blob): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas 2d が使えません');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** テキスト版タイル（検算用）。PNG のデコード結果と比べるために使う */
export async function fetchDemTextTile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const url = `${GSI_BASE}/dem/${z}/${x}/${y}.txt`;
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) return null;
  const text = await res.text();
  const out = new Float32Array(256 * 256);
  const rows = text.trim().split('\n');
  rows.forEach((row, j) => {
    row.split(',').forEach((v, i) => {
      out[j * 256 + i] = v.trim() === 'e' ? Number.NaN : Number(v);
    });
  });
  return out;
}
