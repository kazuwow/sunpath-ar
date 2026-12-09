import { computeHorizon } from '../core/horizon';
import { elevationAt } from '../data/elevation';
import { HorizonDem } from '../data/demTileSet';
import { parseLatLon } from '../core/parseLatLon';
import { getCurrentLocation } from '../sensors/location';
import { PRESETS, store } from '../state';

const fmt = (v: number, d: number) => v.toFixed(d);

/** 地点を変えたら、観測点の標高と地平線を DEM から求め直す */
export async function setPlace(name: string, lat: number, lon: number): Promise<void> {
  store.set({
    place: { name, lat, lon },
    elevation: null,
    elevationStatus: 'loading',
    elevationError: undefined,
    horizon: null,
    horizonStatus: 'idle',
    horizonError: undefined,
  });
  const stale = () => {
    const cur = store.get().place;
    return cur.lat !== lat || cur.lon !== lon; // 途中で別の地点に変わった
  };
  let ground: number;
  try {
    const r = await elevationAt(lat, lon);
    if (stale()) return;
    if (!r) {
      store.set({ elevationStatus: 'error', elevationError: 'この地点の標高データがありません（海や国外など）' });
      return;
    }
    store.set({ elevation: r, elevationStatus: 'ok' });
    ground = r.elevation;
  } catch (e) {
    store.set({ elevationStatus: 'error', elevationError: e instanceof Error ? e.message : String(e) });
    return;
  }
  try {
    const dem = new HorizonDem();
    store.set({ horizonStatus: 'loading', horizonProgress: { done: 0, total: 0 } });
    await dem.load(lat, lon, (p) => {
      if (!stale()) store.set({ horizonProgress: p });
    });
    if (stale()) return;
    store.set({ horizonStatus: 'computing' });
    await new Promise((r) => setTimeout(r, 30)); // 「計算中」を画面に出してから計算する
    const t0 = performance.now();
    const horizon = computeHorizon({ lat, lon, groundElevation: ground, sampler: dem.sampler });
    console.info(`horizon computed in ${Math.round(performance.now() - t0)} ms`);
    if (stale()) return;
    store.set({ horizon, horizonStatus: 'ok' });
  } catch (e) {
    if (!stale()) store.set({ horizonStatus: 'error', horizonError: e instanceof Error ? e.message : String(e) });
  }
}

export function renderLocationPanel(parent: HTMLElement): void {
  const el = document.createElement('section');
  el.className = 'card';
  el.innerHTML = `
    <h2>地点</h2>
    <p class="place-name"></p>
    <p class="detail place-detail"></p>
    <div class="row">
      <button type="button" data-act="gps">現在地を使う</button>
      <button type="button" class="secondary" data-act="preset"></button>
    </div>
    <div class="paste">
      <label>地図の座標を貼り付け
        <input data-f="coord" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="(36.1729215, 139.0495197)" />
      </label>
      <p class="hint" data-f="preview">Google マップで地点を長押ししてピンを立て、表示された緯度・経度をタップしてコピーし、ここに貼り付けます。地理院地図の URL も使えます。</p>
      <div class="row">
        <button type="button" class="secondary" data-act="clip">コピーした座標を貼り付け</button>
        <button type="button" class="secondary" data-act="manual" disabled>この地点にする</button>
      </div>
    </div>
    <p class="hint">位置情報は端末の中だけで使い、どこにも送信しません。</p>`;
  parent.appendChild(el);

  const name = el.querySelector<HTMLParagraphElement>('.place-name')!;
  const detail = el.querySelector<HTMLParagraphElement>('.place-detail')!;
  const gps = el.querySelector<HTMLButtonElement>('[data-act=gps]')!;
  const preset = el.querySelector<HTMLButtonElement>('[data-act=preset]')!;
  const manual = el.querySelector<HTMLButtonElement>('[data-act=manual]')!;
  const coordIn = el.querySelector<HTMLInputElement>('[data-f=coord]')!;
  const preview = el.querySelector<HTMLParagraphElement>('[data-f=preview]')!;
  const clip = el.querySelector<HTMLButtonElement>('[data-act=clip]')!;
  const help = preview.textContent!;
  preset.textContent = PRESETS[0].name;

  gps.addEventListener('click', async () => {
    gps.disabled = true;
    gps.textContent = '取得中…';
    try {
      const c = await getCurrentLocation();
      await setPlace(`現在地（精度 ±${Math.round(c.accuracy)}m）`, c.latitude, c.longitude);
    } catch (e) {
      detail.textContent = e instanceof Error ? e.message : String(e);
    } finally {
      gps.disabled = false;
      gps.textContent = '現在地を使う';
    }
  });
  preset.addEventListener('click', () => setPlace(PRESETS[0].name, PRESETS[0].lat, PRESETS[0].lon));
  // 入力・貼り付けのたびに読み取り結果を見せる。読めたら「この地点にする」を押せるようにする
  const check = () => {
    const v = coordIn.value.trim();
    const p = v ? parseLatLon(v) : null;
    manual.disabled = !p;
    preview.classList.toggle('err', !!v && !p);
    preview.textContent = !v
      ? help
      : p
        ? `北緯 ${fmt(p.lat, 6)}°、東経 ${fmt(p.lon, 6)}° を読み取りました`
        : '緯度・経度を読み取れませんでした。例: (36.1729215, 139.0495197)';
    return p;
  };
  coordIn.addEventListener('input', check);
  // 貼り付けたら、読めた時点でその地点にする
  coordIn.addEventListener('paste', () => setTimeout(() => {
    if (check()) apply();
  }, 0));
  const apply = () => {
    const p = check();
    if (!p) return;
    void setPlace('貼り付けた地点', p.lat, p.lon);
    coordIn.value = '';
    check();
    coordIn.blur();
  };
  manual.addEventListener('click', apply);
  coordIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') apply();
  });
  clip.addEventListener('click', async () => {
    try {
      // iPhone では「ペースト」の確認が出るので、それをタップする
      coordIn.value = await navigator.clipboard.readText();
      if (check()) apply();
    } catch {
      preview.textContent = 'コピーした内容を読めませんでした。上の欄を長押しして「ペースト」してください。';
      coordIn.focus();
    }
  });

  const render = () => {
    const s = store.get();
    name.textContent = s.place.name;
    const elev =
      s.elevationStatus === 'loading'
        ? '標高を取得中…'
        : s.elevationStatus === 'ok' && s.elevation
          ? `標高 ${s.elevation.elevation.toFixed(1)} m（${s.elevation.source.label}）`
          : s.elevationStatus === 'error'
            ? `標高を取得できません: ${s.elevationError}`
            : '';
    detail.textContent = `北緯 ${fmt(s.place.lat, 5)}°、東経 ${fmt(s.place.lon, 5)}°\n${elev}`;
  };
  store.subscribe(render);
  render();
}
