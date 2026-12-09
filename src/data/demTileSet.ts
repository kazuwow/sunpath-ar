import { decodeTile } from '../core/demDecode';
import { lonLatToWorldPixel, TILE_SIZE } from '../core/geo';
import { decodePng } from '../core/pngDecode';
import { DEM_SOURCES, tileUrl, type DemSource } from './demTiles';
import { getCachedTile, putCachedTile } from './tileCache';

const src = (id: string): DemSource => DEM_SOURCES.find((s) => s.id === id)!;

/** 1タイル分（キャッシュ優先、なければ取得してキャッシュ）。未整備なら null */
async function loadTile(url: string): Promise<Float32Array | null> {
  let c = await getCachedTile(url);
  if (!c) {
    let res: Response;
    try {
      res = await fetch(url, { mode: 'cors' });
    } catch {
      throw new Error('標高タイルを取得できません（通信エラー）');
    }
    if (res.status === 404) c = { status: 'missing' };
    else if (!res.ok) throw new Error(`標高タイルを取得できません（HTTP ${res.status}）`);
    else c = { status: 'ok', bytes: await res.arrayBuffer() };
    await putCachedTile(url, c);
  }
  if (c.status === 'missing') return null;
  return decodeTile((await decodePng(c.bytes)).rgba, TILE_SIZE);
}

/** 同時に取りに行くタイル数を抑えて順に処理する */
async function runLimited<T>(items: T[], limit: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

/** 1つのズームのタイル群。読み込んだ後は同期的に標高を返せる */
export class TileLayer {
  readonly tiles = new Map<string, Float32Array | null>();
  constructor(readonly z: number) {}

  /** 円（中心・半径[m]）にかかるタイル番号の一覧 */
  tilesInRadius(lat: number, lon: number, radius: number): Array<[number, number]> {
    const dLat = radius / 111_320;
    const dLon = radius / (111_320 * Math.cos((lat * Math.PI) / 180));
    const a = lonLatToWorldPixel(lat + dLat, lon - dLon, this.z);
    const b = lonLatToWorldPixel(lat - dLat, lon + dLon, this.z);
    const out: Array<[number, number]> = [];
    for (let ty = Math.floor(a.y / TILE_SIZE); ty <= Math.floor(b.y / TILE_SIZE); ty++)
      for (let tx = Math.floor(a.x / TILE_SIZE); tx <= Math.floor(b.x / TILE_SIZE); tx++) out.push([tx, ty]);
    return out;
  }

  private pixel(X: number, Y: number): number {
    const t = this.tiles.get(`${Math.floor(X / TILE_SIZE)}/${Math.floor(Y / TILE_SIZE)}`);
    if (!t) return Number.NaN;
    return t[(Y % TILE_SIZE) * TILE_SIZE + (X % TILE_SIZE)];
  }

  /** 4画素からの補間。どれかが無効値なら最寄りの画素 */
  sample(lat: number, lon: number): number {
    const p = lonLatToWorldPixel(lat, lon, this.z);
    const x = p.x - 0.5, y = p.y - 0.5;
    const X0 = Math.floor(x), Y0 = Math.floor(y);
    const fx = x - X0, fy = y - Y0;
    const v00 = this.pixel(X0, Y0), v10 = this.pixel(X0 + 1, Y0), v01 = this.pixel(X0, Y0 + 1), v11 = this.pixel(X0 + 1, Y0 + 1);
    if (Number.isNaN(v00) || Number.isNaN(v10) || Number.isNaN(v01) || Number.isNaN(v11)) {
      return this.pixel(Math.floor(p.x), Math.floor(p.y));
    }
    return v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
  }
}

export interface LoadProgress { done: number; total: number }

/**
 * 地平線計算用の標高データ。距離で解像度を変える:
 *   0〜3km   z15（DEM5A → 5B → 5C、どれもなければ z14 の DEM10B）
 *   3〜10km  z12（DEM10B）
 *   10〜25km z10（DEM10B）
 */
export class HorizonDem {
  near = new TileLayer(15);
  nearFallback = new TileLayer(14);
  mid = new TileLayer(12);
  far = new TileLayer(10);
  /** 検算用: 25km より先（〜60km）。z9 の DEM10B */
  veryFar = new TileLayer(9);

  async load(lat: number, lon: number, onProgress?: (p: LoadProgress) => void, maxDistance = 25_000): Promise<void> {
    type Job = { layer: TileLayer; tx: number; ty: number; chain: DemSource[] };
    const jobs: Job[] = [];
    for (const [tx, ty] of this.near.tilesInRadius(lat, lon, 3_000)) jobs.push({ layer: this.near, tx, ty, chain: [src('dem5a'), src('dem5b'), src('dem5c')] });
    for (const [tx, ty] of this.mid.tilesInRadius(lat, lon, 10_000)) jobs.push({ layer: this.mid, tx, ty, chain: [src('dem10b')] });
    for (const [tx, ty] of this.far.tilesInRadius(lat, lon, 25_000)) jobs.push({ layer: this.far, tx, ty, chain: [src('dem10b')] });
    if (maxDistance > 25_000)
      for (const [tx, ty] of this.veryFar.tilesInRadius(lat, lon, maxDistance)) jobs.push({ layer: this.veryFar, tx, ty, chain: [src('dem10b')] });
    let done = 0;
    let total = jobs.length;
    onProgress?.({ done, total });
    const run = async (j: Job) => {
      let data: Float32Array | null = null;
      for (const s of j.chain) {
        data = await loadTile(tileUrl(s, j.layer.z, j.tx, j.ty));
        if (data) break;
      }
      j.layer.tiles.set(`${j.tx}/${j.ty}`, data);
      onProgress?.({ done: ++done, total });
    };
    await runLimited(jobs, 6, run);

    // 5m メッシュがないタイルは、その範囲の z14（DEM10B）で補う
    const parents = new Set<string>();
    for (const [key, v] of this.near.tiles) {
      if (v) continue;
      const [tx, ty] = key.split('/').map(Number);
      parents.add(`${tx >> 1}/${ty >> 1}`);
    }
    total += parents.size;
    await runLimited([...parents], 6, async (key) => {
      const [tx, ty] = key.split('/').map(Number);
      this.nearFallback.tiles.set(key, await loadTile(tileUrl(src('dem10b'), 14, tx, ty)));
      onProgress?.({ done: ++done, total });
    });
  }

  /** 診断用: 各層で読み込めたタイル数と未整備のタイル数 */
  stats(): string {
    const f = (name: string, l: TileLayer) => {
      let ok = 0, miss = 0;
      for (const v of l.tiles.values()) v ? ok++ : miss++;
      return `${name} z${l.z}: ${ok}枚（未整備 ${miss}）`;
    };
    return [f('近距離', this.near), f('近距離の代替', this.nearFallback), f('中距離', this.mid), f('遠距離', this.far), f('検算用の遠距離', this.veryFar)].join('\n');
  }

  /** computeHorizon に渡す標高関数 */
  sampler = (lat: number, lon: number, distance: number): number => {
    if (distance < 3_000) {
      const v = this.near.sample(lat, lon);
      if (Number.isFinite(v)) return v;
      const f = this.nearFallback.sample(lat, lon);
      if (Number.isFinite(f)) return f;
    }
    if (distance < 10_000) {
      const v = this.mid.sample(lat, lon);
      if (Number.isFinite(v)) return v;
    }
    if (distance <= 25_000) return this.far.sample(lat, lon);
    return this.veryFar.sample(lat, lon);
  };
}
