import { horizonAt } from '../core/horizon';
import { flatSunTimes, hourMarks, seasonDates, sunPath, sunPosition, type SunPoint } from '../core/sun';
import { formatJstHm, formatYmd, parseYmd, type YMD } from '../core/time';
import { store } from '../state';

/** 表示範囲（方位は北東〜北西、高度は -5°〜80°） */
const AZ_MIN = 45, AZ_MAX = 315, ALT_MIN = -5, ALT_MAX = 80;
const AZ_LABELS: Array<[number, string]> = [
  [45, '北東'], [90, '東'], [135, '南東'], [180, '南'], [225, '南西'], [270, '西'], [315, '北西'],
];

interface Series { key: string; label: string; ymd: YMD; color: string; width: number; labelHours: boolean }

export function renderSkyChart(parent: HTMLElement): void {
  const el = document.createElement('section');
  el.className = 'card';
  el.innerHTML = `
    <h2>スカイチャート</h2>
    <p class="hint">横軸が方位、縦軸が仰角です。茶色の部分が山（地形）で、その上の線が稜線です。</p>
    <p class="detail horizon-status"></p>
    <label class="date">日付 <input type="date" /></label>
    <div class="chart-wrap"><canvas></canvas></div>
    <div class="legend"></div>
    <table class="times"><thead><tr><th></th><th>日付</th><th>日の出</th><th>日の入り</th><th>南中高度</th></tr></thead><tbody></tbody></table>
    <p class="hint">日の出・日の入りは平らな地平線（標高0m）での時刻です。</p>`;
  parent.appendChild(el);
  const canvas = el.querySelector('canvas')!;
  const dateIn = el.querySelector<HTMLInputElement>('input[type=date]')!;
  const legend = el.querySelector<HTMLDivElement>('.legend')!;
  const tbody = el.querySelector('tbody')!;
  const hzStatus = el.querySelector<HTMLParagraphElement>('.horizon-status')!;

  dateIn.addEventListener('change', () => {
    const d = parseYmd(dateIn.value);
    if (d) store.set({ date: d });
  });

  const draw = () => {
    const s = store.get();
    dateIn.value = formatYmd(s.date);
    const { lat, lon } = s.place;
    const seasons = seasonDates(s.date.y, lat, lon);
    const series: Series[] = [
      { key: 'summer', label: '夏至', ymd: seasons.summer, color: '#ff7a59', width: 2, labelHours: false },
      { key: 'equinox', label: '春分・秋分', ymd: seasons.spring, color: '#f2c94c', width: 2, labelHours: false },
      { key: 'winter', label: '冬至', ymd: seasons.winter, color: '#5ab0ff', width: 2, labelHours: false },
      { key: 'today', label: '選んだ日', ymd: s.date, color: '#ffffff', width: 3, labelHours: true },
    ];

    // キャンバスの大きさ（高解像度画面に合わせる）
    const cssW = canvas.parentElement!.clientWidth;
    const cssH = Math.round(Math.min(360, Math.max(260, cssW * 0.75)));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padL = 30, padR = 20, padT = 10, padB = 24;
    const X = (az: number) => padL + ((az - AZ_MIN) / (AZ_MAX - AZ_MIN)) * (cssW - padL - padR);
    const Y = (alt: number) => padT + ((ALT_MAX - alt) / (ALT_MAX - ALT_MIN)) * (cssH - padT - padB);

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.font = '11px -apple-system, sans-serif';
    // 目盛り
    ctx.strokeStyle = '#2c3845';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#98a6b4';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let a = 0; a <= ALT_MAX; a += 10) {
      ctx.beginPath(); ctx.moveTo(X(AZ_MIN), Y(a)); ctx.lineTo(X(AZ_MAX), Y(a)); ctx.stroke();
      ctx.fillText(`${a}°`, padL - 4, Y(a));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const [az, name] of AZ_LABELS) {
      ctx.beginPath(); ctx.moveTo(X(az), Y(ALT_MAX)); ctx.lineTo(X(az), Y(ALT_MIN)); ctx.stroke();
      ctx.fillText(name, X(az), Y(ALT_MIN) + 6);
    }
    // 地平線（地形）。計算前は平らな線
    const hz = s.horizon;
    const hzAlt = (az: number) => (hz ? horizonAt(hz, az) : 0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(X(AZ_MIN), Y(ALT_MAX), X(AZ_MAX) - X(AZ_MIN), Y(ALT_MIN) - Y(ALT_MAX));
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(X(AZ_MIN), Y(ALT_MIN));
    for (let az = AZ_MIN; az <= AZ_MAX; az += 0.5) ctx.lineTo(X(az), Y(hzAlt(az)));
    ctx.lineTo(X(AZ_MAX), Y(ALT_MIN));
    ctx.closePath();
    ctx.fillStyle = 'rgba(92, 70, 45, 0.85)';
    ctx.fill();
    ctx.strokeStyle = '#c9a36b';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let az = AZ_MIN; az <= AZ_MAX; az += 0.5) {
      const x = X(az), y = Y(hzAlt(az));
      if (az === AZ_MIN) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    const clipTo = () => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(X(AZ_MIN), Y(ALT_MAX), X(AZ_MAX) - X(AZ_MIN), Y(ALT_MIN) - Y(ALT_MAX));
      ctx.clip();
    };
    // 軌道
    for (const sr of series) {
      const pts: SunPoint[] = sunPath(sr.ymd, lat, lon, 5, ALT_MIN);
      clipTo();
      // 山に隠れている部分は薄く、見えている部分ははっきり描く
      ctx.strokeStyle = sr.color;
      ctx.lineWidth = sr.width;
      ctx.globalAlpha = 0.3;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(X(p.az), Y(p.alt)) : ctx.moveTo(X(p.az), Y(p.alt))));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      let pen = false;
      for (const p of pts) {
        if (p.alt > hzAlt(p.az)) {
          if (pen) ctx.lineTo(X(p.az), Y(p.alt));
          else ctx.moveTo(X(p.az), Y(p.alt));
          pen = true;
        } else pen = false;
      }
      ctx.stroke();
      // 時刻マーク（山に隠れている時刻は白抜き）
      ctx.fillStyle = sr.color;
      for (const m of hourMarks(sr.ymd, lat, lon, ALT_MIN)) {
        const visible = m.alt > hzAlt(m.az);
        ctx.beginPath();
        ctx.arc(X(m.az), Y(m.alt), sr.labelHours ? 3.5 : 2.5, 0, Math.PI * 2);
        if (visible) ctx.fill();
        else {
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        if (sr.labelHours && m.alt > -1) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.globalAlpha = visible ? 1 : 0.5;
          ctx.fillText(String(m.hour), X(m.az), Y(m.alt) - 5);
          ctx.globalAlpha = 1;
        }
      }
      ctx.restore();
    }

    hzStatus.textContent =
      s.horizonStatus === 'loading'
        ? `山の稜線を計算するため標高タイルを読み込み中… ${s.horizonProgress?.done ?? 0} / ${s.horizonProgress?.total ?? 0}`
        : s.horizonStatus === 'computing'
          ? '山の稜線を計算中…'
          : s.horizonStatus === 'error'
            ? `稜線を計算できませんでした: ${s.horizonError}`
            : s.horizonStatus === 'ok'
              ? ''
              : '稜線は地点の標高を取得したあとに計算します';

    legend.innerHTML = series
      .map((sr) => `<span><i style="background:${sr.color}"></i>${sr.label}</span>`)
      .join('');
    tbody.innerHTML = series
      .map((sr) => {
        const t = flatSunTimes(sr.ymd, lat, lon);
        const noonAlt = sunPosition(t.noon, lat, lon).alt;
        return `<tr><td><i style="background:${sr.color}"></i>${sr.label}</td><td>${sr.ymd.m}/${sr.ymd.d}</td><td>${formatJstHm(t.sunrise)}</td><td>${formatJstHm(t.sunset)}</td><td>${noonAlt.toFixed(1)}°</td></tr>`;
      })
      .join('');
  };

  store.subscribe(draw);
  window.addEventListener('resize', draw);
  requestAnimationFrame(draw);
}
