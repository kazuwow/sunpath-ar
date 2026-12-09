import { lonLatToTilePixel } from '../core/geo';
import { DEM_SOURCES, fetchDemTextTile, fetchDemTile, tileUrl } from '../data/demTiles';
import { apparentElevation, computeHorizon, DEFAULT_BANDS, destination, distanceAndAzimuth, horizonAt } from '../core/horizon';
import { HorizonDem } from '../data/demTileSet';
import { elevationAt } from '../data/elevation';
import { CHECK_PEAKS } from '../data/peaks';
import { getCurrentLocation } from '../sensors/location';
import { PRESETS } from '../state';

/** 確認用の地点: 鬼石総合支所付近（公共の場所）。藤岡市ガイドブック記載の位置 */
const TEST_POINT = { name: '鬼石総合支所付近', lat: 36 + 9 / 60 + 18 / 3600, lon: 139 + 3 / 60 + 40 / 3600 };

type Status = 'idle' | 'ok' | 'ng' | 'warn' | 'run';
const STATUS_TEXT: Record<Status, string> = { idle: '未確認', ok: 'OK', ng: 'NG', warn: '注意', run: '確認中…' };

interface Card {
  el: HTMLElement;
  set(status: Status, detail?: string): void;
  button(label: string, onClick: () => Promise<void> | void): HTMLButtonElement;
}

function card(parent: HTMLElement, title: string): Card {
  const el = document.createElement('section');
  el.className = 'card';
  el.innerHTML = `<h2><span></span><span class="badge"></span></h2><p class="detail"></p>`;
  el.querySelector('h2 span')!.textContent = title;
  const badge = el.querySelector<HTMLSpanElement>('.badge')!;
  const detail = el.querySelector<HTMLParagraphElement>('.detail')!;
  parent.appendChild(el);
  const c: Card = {
    el,
    set(status, text) {
      badge.className = `badge ${status === 'run' ? '' : status}`;
      badge.textContent = STATUS_TEXT[status];
      if (text !== undefined) detail.textContent = text;
    },
    button(label, onClick) {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await onClick();
        } catch (e) {
          c.set('ng', `エラー: ${e instanceof Error ? e.message : String(e)}`);
        } finally {
          b.disabled = false;
        }
      });
      el.appendChild(b);
      return b;
    },
  };
  c.set('idle', '');
  return c;
}

const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');

export function renderDiagnostics(root: HTMLElement): void {
  const main = document.createElement('main');
  main.innerHTML = `<h1>日照AR 診断ページ</h1>
<p class="lead">この端末で、カメラ・位置情報・向きセンサー・国土地理院の標高タイルが使えるかを確認します。位置情報はこの画面に表示するだけで、どこにも送信しません。</p>`;
  root.appendChild(main);

  // 1. HTTPS
  const https = card(main, '1. HTTPS（安全な接続）');
  if (window.isSecureContext) https.set('ok', `${location.origin} で開いています`);
  else https.set('ng', 'HTTPS ではないため、カメラ・位置情報・センサーが使えません');

  // 2. 標高タイル
  const dem = card(main, '2. 国土地理院 標高タイル');
  dem.set('idle', `${TEST_POINT.name}（北緯${fmt(TEST_POINT.lat, 4)}°、東経${fmt(TEST_POINT.lon, 4)}°）の標高を、各種類のタイルから読み取ります。`);
  dem.button('標高タイルを確認する', async () => {
    dem.set('run', '取得中…');
    const lines: string[] = [];
    let anyOk = false;
    let cors = false;
    for (const src of DEM_SOURCES) {
      const z = src.maxZoom;
      const t = lonLatToTilePixel(TEST_POINT.lat, TEST_POINT.lon, z);
      const r = await fetchDemTile(tileUrl(src, z, t.tx, t.ty));
      if (r.kind === 'ok') {
        anyOk = true;
        const h = r.heights[Math.floor(t.py) * 256 + Math.floor(t.px)];
        lines.push(`○ ${src.label} z${z}: ${fmt(h)} m`);
      } else if (r.kind === 'not-found') {
        lines.push(`－ ${src.label} z${z}: この地点は未整備（HTTP ${r.status}）`);
      } else if (r.kind === 'cors-blocked') {
        cors = true;
        lines.push(`× ${src.label} z${z}: 届いたが画素を読めない（CORS）`);
      } else {
        lines.push(`× ${src.label} z${z}: 通信エラー`);
      }
    }
    // PNG のデコード結果を、テキスト版（同じ DEM10B z14 タイル）と全画素で比べる。
    // 自前デコードと canvas デコードの両方を比べ、ずれの原因が canvas かデータかを切り分ける
    const z = 14;
    const t = lonLatToTilePixel(TEST_POINT.lat, TEST_POINT.lon, z);
    const url = tileUrl(DEM_SOURCES[3], z, t.tx, t.ty);
    const [js, cv, txt] = await Promise.all([
      fetchDemTile(url, 'js').catch((e) => ({ kind: 'network-error' as const, message: String(e) })),
      fetchDemTile(url, 'canvas').catch((e) => ({ kind: 'network-error' as const, message: String(e) })),
      fetchDemTextTile(z, t.tx, t.ty).catch(() => null),
    ]);
    let decodeOk = false;
    const compare = (a: Float32Array, b: Float32Array) => {
      let maxDiff = 0, maxIdx = -1, diffCount = 0, nanMismatch = 0;
      for (let i = 0; i < a.length; i++) {
        if (Number.isNaN(a[i]) !== Number.isNaN(b[i])) { nanMismatch++; continue; }
        if (Number.isNaN(a[i])) continue;
        const d = Math.abs(a[i] - b[i]);
        if (d > 0.011) diffCount++;
        if (d > maxDiff) { maxDiff = d; maxIdx = i; }
      }
      return { maxDiff, maxIdx, diffCount, nanMismatch };
    };
    if (js.kind === 'ok' && cv.kind === 'ok') {
      const c = compare(js.heights, cv.heights);
      decodeOk = c.diffCount === 0 && c.nanMismatch === 0;
      lines.push(`自前デコード と canvas: ずれた画素 ${c.diffCount}、最大差 ${fmt(c.maxDiff)} m → ${decodeOk ? '一致' : '不一致'}`);
    } else {
      lines.push(`自前デコード: ${js.kind === 'ok' ? 'OK' : js.kind}、canvas: ${cv.kind === 'ok' ? 'OK' : cv.kind}`);
    }
    if (js.kind === 'ok' && txt) {
      const c = compare(js.heights, txt);
      // テキスト版は PNG 版と元データの版が異なり、数m以内の差が出ることがある（参考値）
      lines.push(`（参考）自前デコード と テキスト版: ずれた画素 ${c.diffCount} / 65,536、最大差 ${fmt(c.maxDiff)} m、無効値の不一致 ${c.nanMismatch}`);
      if (c.maxIdx >= 0 && c.diffCount > 0) {
        const i = c.maxIdx;
        const rgb = `(${js.rgba[i * 4]},${js.rgba[i * 4 + 1]},${js.rgba[i * 4 + 2]})`;
        lines.push(`　最大差の画素 x=${i % 256}, y=${Math.floor(i / 256)}: PNG ${fmt(js.heights[i])} m ${rgb} / テキスト ${fmt(txt[i])} m`);
      }
    } else {
      lines.push('テキスト版との比較: 取得できず');
    }
    lines.push('', `地理院地図で同じ地点の標高を確かめる: https://maps.gsi.go.jp/#17/${fmt(TEST_POINT.lat, 6)}/${fmt(TEST_POINT.lon, 6)}/`);
    const status: Status = cors ? 'ng' : anyOk && decodeOk ? 'ok' : anyOk ? 'warn' : 'ng';
    dem.set(status, lines.join('\n'));
  });

  // 3. 位置情報
  const loc = card(main, '3. 位置情報（GPS）');
  if (!('geolocation' in navigator)) loc.set('ng', 'この端末・ブラウザでは位置情報が使えません');
  loc.button('現在地を取得する', async () => {
    loc.set('run', '取得中…（許可を求められたら「許可」）');
    const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }),
    ).catch((e: GeolocationPositionError) => {
      throw new Error(e.code === 1 ? '位置情報が許可されていません（設定 > プライバシー > 位置情報サービス > Safari）' : e.message);
    });
    const c = pos.coords;
    loc.set(
      'ok',
      `緯度 ${fmt(c.latitude, 5)}°、経度 ${fmt(c.longitude, 5)}°\n精度 ±${fmt(c.accuracy, 0)} m` +
        (c.altitude !== null ? `\nGPS高度 ${fmt(c.altitude, 0)} m（±${fmt(c.altitudeAccuracy ?? NaN, 0)} m、参考値）` : ''),
    );
  });

  // 4. 向きセンサー
  const ori = card(main, '4. 向きセンサー（方位・傾き）');
  ori.set('idle', 'ボタンを押したあと、スマホを水平にゆっくり回してください。');
  ori.button('センサーを許可して確認する', async () => {
    type IOSOrientation = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };
    const DOE = window.DeviceOrientationEvent as IOSOrientation | undefined;
    if (!DOE) {
      ori.set('ng', 'この端末・ブラウザでは向きセンサーが使えません');
      return;
    }
    if (typeof DOE.requestPermission === 'function') {
      const r = await DOE.requestPermission();
      if (r !== 'granted') {
        ori.set('ng', 'センサーが許可されませんでした。Safari を一度閉じて開き直し、もう一度押してください');
        return;
      }
    }
    let got = false;
    const show = (source: string, heading: number | null, e: DeviceOrientationEvent, accuracy?: number) => {
      got = true;
      ori.set(
        heading === null ? 'warn' : 'ok',
        `取得元: ${source}\n方位（磁北基準）: ${heading === null ? '取得できず' : fmt(heading, 1) + '°'}` +
          (accuracy !== undefined ? `（精度 ±${fmt(accuracy, 0)}°）` : '') +
          `\n前後の傾き beta: ${fmt(e.beta ?? NaN, 1)}°\n左右の傾き gamma: ${fmt(e.gamma ?? NaN, 1)}°`,
      );
    };
    type IOSEvent = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };
    window.addEventListener('deviceorientation', (e: IOSEvent) => {
      if (typeof e.webkitCompassHeading === 'number') show('iOS（webkitCompassHeading）', e.webkitCompassHeading, e, e.webkitCompassAccuracy);
    });
    window.addEventListener('deviceorientationabsolute' as 'deviceorientation', (e: DeviceOrientationEvent) => {
      if (e.alpha !== null) show('Android（deviceorientationabsolute）', (360 - e.alpha) % 360, e);
    });
    ori.set('run', 'センサーの値を待っています…');
    await new Promise((r) => setTimeout(r, 3000));
    if (!got) ori.set('ng', '3秒待っても方位が届きませんでした（PCや一部の端末では使えません）');
  });

  // 5. カメラ
  const cam = card(main, '5. 背面カメラ');
  let stream: MediaStream | null = null;
  const video = document.createElement('video');
  video.playsInline = true;
  video.muted = true;
  video.hidden = true;
  cam.el.appendChild(video);
  cam.button('カメラを確認する', async () => {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
      video.hidden = true;
      cam.set('idle', 'カメラを止めました');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      cam.set('ng', 'この端末・ブラウザではカメラが使えません');
      return;
    }
    cam.set('run', '起動中…（許可を求められたら「許可」）');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    const s = stream.getVideoTracks()[0].getSettings();
    cam.set('ok', `映像 ${s.width}×${s.height}、向き: ${s.facingMode ?? '不明'}\nもう一度押すとカメラを止めます`);
  });

  // 6. 山頂の検算
  const pk = card(main, '6. 山頂の検算（地平線の計算）');
  pk.set('idle', '選んだ地点から見た既知の山頂の方位・仰角と、標高タイルから計算した地平線を比べます。');
  const sel = document.createElement('select');
  sel.innerHTML =
    PRESETS.map((p, i) => `<option value="${i}">${p.name}</option>`).join('') + '<option value="gps">現在地（GPS）</option>';
  pk.el.querySelector('.detail')!.after(sel);
  pk.button('山頂を検算する', async () => {
    let P: { name: string; lat: number; lon: number };
    if (sel.value === 'gps') {
      pk.set('run', '現在地を取得中…');
      const c = await getCurrentLocation();
      P = { name: `現在地（±${Math.round(c.accuracy)}m）`, lat: c.latitude, lon: c.longitude };
    } else P = PRESETS[Number(sel.value)];
    pk.set('run', '標高タイルを読み込み中…');
    const ground = await elevationAt(P.lat, P.lon);
    if (!ground) throw new Error('観測点の標高を取得できません');
    const dem = new HorizonDem();
    // 検算では 60km 先までの山を対象にする（アプリ本体の地平線は 25km まで）
    await dem.load(P.lat, P.lon, (p) => pk.set('run', `標高タイルを読み込み中… ${p.done} / ${p.total}`), 60_000);
    pk.set('run', '地平線を計算中…');
    await new Promise((r) => setTimeout(r, 30));
    const t0 = performance.now();
    const hz = computeHorizon({ lat: P.lat, lon: P.lon, groundElevation: ground.elevation, sampler: dem.sampler });
    const ms = Math.round(performance.now() - t0);
    const hzFar = computeHorizon({
      lat: P.lat, lon: P.lon, groundElevation: ground.elevation, sampler: dem.sampler,
      bands: [...DEFAULT_BANDS, { until: 60_000, step: 250 }],
    });
    const near = computeHorizon({ lat: P.lat, lon: P.lon, groundElevation: ground.elevation, sampler: dem.sampler, minDistance: 20, azStep: 45 });
    const lines = [
      `${P.name}（北緯 ${fmt(P.lat, 5)}°、東経 ${fmt(P.lon, 5)}°）`,
      `観測点の標高 ${fmt(ground.elevation, 1)} m（${ground.source.label}）＋目線1.5m、計算 ${ms} ms`,
      `近距離タイルでの観測点の標高 ${fmt(dem.near.sample(P.lat, P.lon), 1)} m`,
      dem.stats(),
      '',
      `西（270°）方向の地形断面: ${[0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5]
        .map((km) => {
          const q = destination(P.lat, P.lon, 270, km * 1000);
          return `${km}km ${fmt(dem.sampler(q.lat, q.lon, km * 1000), 0)}m`;
        })
        .join('、')}`,
      '',
      '8方位の地平線（100m より先／20m から見た場合）:',
      ...['北', '北東', '東', '南東', '南', '南西', '西', '北西'].map((n, i) => {
        const a = horizonAt(hz, i * 45);
        const ad = hz.distance[Math.round((i * 45) / hz.azStep)];
        return `　${n} ${fmt(a, 1)}°（${fmt(ad / 1000, 2)} km）／ ${fmt(near.elevation[i], 1)}°（${fmt(near.distance[i] / 1000, 2)} km）`;
      }),
      '',
    ];
    let matched = 0;
    for (const p of CHECK_PEAKS) {
      const { distance, azimuth } = distanceAndAzimuth(P.lat, P.lon, p.lat, p.lon);
      const peakEl = apparentElevation(p.elevation, ground.elevation + 1.5, distance);
      if (distance > 60_000) continue;
      const h = horizonAt(hzFar, azimuth);
      const hzDist = hzFar.distance[Math.round(azimuth / hzFar.azStep) % hzFar.distance.length];
      const diff = h - peakEl;
      const verdict =
        Math.abs(diff) <= 0.3 && Math.abs(hzDist - distance) < 1500
          ? '○ 山頂が稜線になっている'
          : diff > 0.3
            ? `× 手前の地形（${fmt(hzDist / 1000, 2)} km先）に隠れる`
            : '△ 一致しない';
      if (verdict.startsWith('○')) matched++;
      lines.push(
        `${p.name}（${p.elevation} m、${fmt(distance / 1000, 1)} km）`,
        `　方位 ${fmt(azimuth, 1)}°、山頂の仰角 ${fmt(peakEl)}° / 地平線 ${fmt(h)}°（${fmt(hzDist / 1000, 2)} km先、差 ${diff >= 0 ? '+' : ''}${fmt(diff)}°）`,
        `　${verdict}`,
      );
    }
    pk.set(matched >= 2 ? 'ok' : 'warn', lines.join('\n'));
  });
}
