import { elevationAt } from '../data/elevation';
import { getCurrentLocation } from '../sensors/location';
import { PRESETS, store } from '../state';

const fmt = (v: number, d: number) => v.toFixed(d);

/** 地点を変えたら観測点の標高を DEM から取り直す */
export async function setPlace(name: string, lat: number, lon: number): Promise<void> {
  store.set({ place: { name, lat, lon }, elevation: null, elevationStatus: 'loading', elevationError: undefined });
  try {
    const r = await elevationAt(lat, lon);
    const cur = store.get().place;
    if (cur.lat !== lat || cur.lon !== lon) return; // 途中で別の地点に変わった
    if (r) store.set({ elevation: r, elevationStatus: 'ok' });
    else store.set({ elevationStatus: 'error', elevationError: 'この地点の標高データがありません（海や国外など）' });
  } catch (e) {
    store.set({ elevationStatus: 'error', elevationError: e instanceof Error ? e.message : String(e) });
  }
}

/** 「36.155, 139.0611」のような貼り付けにも対応する */
function parseLatLon(latText: string, lonText: string): { lat: number; lon: number } | null {
  const both = latText.split(/[,\s、]+/).filter(Boolean);
  const [a, b] = both.length >= 2 ? both : [latText, lonText];
  const lat = Number(a);
  const lon = Number(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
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
    <details>
      <summary>緯度・経度を入力する</summary>
      <div class="row inputs">
        <label>緯度<input inputmode="decimal" data-f="lat" placeholder="36.155" /></label>
        <label>経度<input inputmode="decimal" data-f="lon" placeholder="139.0611" /></label>
      </div>
      <p class="hint">「36.155, 139.0611」の形で緯度の欄にまとめて貼り付けてもかまいません。</p>
      <button type="button" class="secondary" data-act="manual">この地点にする</button>
      <p class="detail err" data-f="err"></p>
    </details>
    <p class="hint">位置情報は端末の中だけで使い、どこにも送信しません。</p>`;
  parent.appendChild(el);

  const name = el.querySelector<HTMLParagraphElement>('.place-name')!;
  const detail = el.querySelector<HTMLParagraphElement>('.place-detail')!;
  const gps = el.querySelector<HTMLButtonElement>('[data-act=gps]')!;
  const preset = el.querySelector<HTMLButtonElement>('[data-act=preset]')!;
  const manual = el.querySelector<HTMLButtonElement>('[data-act=manual]')!;
  const latIn = el.querySelector<HTMLInputElement>('[data-f=lat]')!;
  const lonIn = el.querySelector<HTMLInputElement>('[data-f=lon]')!;
  const err = el.querySelector<HTMLParagraphElement>('[data-f=err]')!;
  preset.textContent = PRESETS[0].name;

  gps.addEventListener('click', async () => {
    gps.disabled = true;
    gps.textContent = '取得中…';
    err.textContent = '';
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
  manual.addEventListener('click', () => {
    const p = parseLatLon(latIn.value.trim(), lonIn.value.trim());
    if (!p) {
      err.textContent = '緯度・経度を数字で入力してください（例: 36.155 と 139.0611）';
      return;
    }
    err.textContent = '';
    setPlace('入力した地点', p.lat, p.lon);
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
