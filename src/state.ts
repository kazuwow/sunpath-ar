import { toJstYmd, type YMD } from './core/time';
import type { ElevationResult } from './data/elevation';
import type { Horizon } from './core/horizon';

/** 確認用の公共の地点（個人宅は使わない） */
export const PRESETS = [
  { name: '鬼石総合支所付近', lat: 36 + 9 / 60 + 18 / 3600, lon: 139 + 3 / 60 + 40 / 3600 },
  // 桜山公園（藤岡市三波川、公共の公園）。座標は観光案内の地図の位置
  { name: '桜山公園付近', lat: 36.165349, lon: 139.02126 },
];

export interface AppState {
  place: { name: string; lat: number; lon: number };
  /** 観測点の標高（DEM から取得、取得前は null） */
  elevation: ElevationResult | null;
  elevationStatus: 'idle' | 'loading' | 'ok' | 'error';
  elevationError?: string;
  date: YMD;
  horizon: Horizon | null;
  horizonStatus: 'idle' | 'loading' | 'computing' | 'ok' | 'error';
  horizonProgress?: { done: number; total: number };
  horizonError?: string;
}

type Listener = (s: AppState) => void;

class Store {
  private s: AppState = {
    place: { ...PRESETS[0] },
    elevation: null,
    elevationStatus: 'idle',
    date: toJstYmd(new Date()),
    horizon: null,
    horizonStatus: 'idle',
  };
  private listeners = new Set<Listener>();
  get(): AppState {
    return this.s;
  }
  set(patch: Partial<AppState>): void {
    this.s = { ...this.s, ...patch };
    this.listeners.forEach((l) => l(this.s));
  }
  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const store = new Store();
