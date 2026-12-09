import { jstHours } from '../core/time';
import { yearSunshine, type YearDay } from '../core/year';
import { store } from '../state';

const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const C = { flat: '#7d8b99', terrain: '#ffb347', band: '#ffb347', bandFlat: 'rgba(125,139,153,0.35)', grid: '#2c3845', text: '#98a6b4', sel: '#ffffff' };

/** 年間グラフ: 日照時間（山を考慮／平地）と、日ごとの日照の帯（何時から何時まで日が当たるか） */
export function renderYearChart(parent: HTMLElement): void {
  const el = document.createElement('section');
  el.className = 'card';
  el.innerHTML = `<h2>年間の日照</h2><p class="detail year-status"></p>
    <p class="chart-title">1日の日照時間</p>
    <div class="legend"><span><i style="background:${C.terrain}"></i>山を考慮</span><span><i style="background:${C.flat}"></i>平地</span></div>
    <div class="chart-wrap"><canvas data-c="hours"></canvas></div>
    <p class="chart-title">日が当たる時間帯</p>
    <div class="legend"><span><i style="background:${C.band}"></i>山を考慮</span><span><i style="background:${C.bandFlat}"></i>平地の日の出〜日の入り</span></div>
    <div class="chart-wrap"><canvas data-c="band"></canvas></div>
    <p class="hint">グラフをタップすると、その日を選びます（スカイチャートと日照サマリーが切り替わります）。</p>`;
  parent.appendChild(el);
  const status = el.querySelector<HTMLParagraphElement>('.year-status')!;
  const cHours = el.querySelector<HTMLCanvasElement>('[data-c=hours]')!;
  const cBand = el.querySelector<HTMLCanvasElement>('[data-c=band]')!;

  let data: YearDay[] | null = null;
  let key = '';
  let running = 0;

  const setup = (c: HTMLCanvasElement, h: number) => {
    const w = c.parentElement!.clientWidth;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = '11px -apple-system, sans-serif';
    return { ctx, w, h };
  };
  const pad = { l: 44, r: 10, t: 8, b: 20 };
  const xOf = (i: number, w: number, n: number) => pad.l + ((i + 0.5) / n) * (w - pad.l - pad.r);

  const monthAxis = (ctx: CanvasRenderingContext2D, w: number, h: number, days: YearDay[]) => {
    ctx.fillStyle = C.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    days.forEach((d, i) => {
      if (d.ymd.d !== 1) return;
      const x = xOf(i, w, days.length);
      ctx.strokeStyle = C.grid;
      ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
      if (d.ymd.m % 2 === 1) ctx.fillText(MONTHS[d.ymd.m - 1], x + 10, h - pad.b + 5);
    });
  };
  const selectedIndex = (days: YearDay[]) => {
    const s = store.get().date;
    return days.findIndex((d) => d.ymd.m === s.m && d.ymd.d === s.d);
  };

  const draw = () => {
    if (!data) return;
    const days = data;
    const n = days.length;
    const sel = selectedIndex(days);

    // 1) 日照時間
    {
      const { ctx, w, h } = setup(cHours, 200);
      const maxH = 16;
      const Y = (hours: number) => pad.t + (1 - hours / maxH) * (h - pad.t - pad.b);
      ctx.fillStyle = C.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let v = 0; v <= maxH; v += 4) {
        ctx.strokeStyle = C.grid;
        ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
        ctx.fillText(`${v}時間`, pad.l - 3, Y(v));
      }
      monthAxis(ctx, w, h, days);
      const line = (color: string, get: (d: YearDay) => number, width: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        days.forEach((d, i) => (i ? ctx.lineTo(xOf(i, w, n), Y(get(d) / 60)) : ctx.moveTo(xOf(i, w, n), Y(get(d) / 60))));
        ctx.stroke();
      };
      line(C.flat, (d) => d.s.flatMinutes, 1.5);
      line(C.terrain, (d) => d.s.minutes, 2.5);
      if (sel >= 0) {
        const x = xOf(sel, w, n);
        ctx.strokeStyle = C.sel; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
        ctx.fillStyle = C.terrain;
        ctx.beginPath(); ctx.arc(x, Y(days[sel].s.minutes / 60), 4, 0, Math.PI * 2); ctx.fill();
      }
    }
    // 2) 日照の帯
    {
      const { ctx, w, h } = setup(cBand, 240);
      const h0 = 4, h1 = 20;
      const Y = (hour: number) => pad.t + ((hour - h0) / (h1 - h0)) * (h - pad.t - pad.b);
      ctx.fillStyle = C.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let v = h0; v <= h1; v += 2) {
        ctx.strokeStyle = C.grid;
        ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
        ctx.fillText(`${v}時`, pad.l - 3, Y(v));
      }
      monthAxis(ctx, w, h, days);
      const bw = Math.max(1, (w - pad.l - pad.r) / n);
      days.forEach((d, i) => {
        const x = xOf(i, w, n) - bw / 2;
        if (d.s.flatSunrise && d.s.flatSunset) {
          ctx.fillStyle = C.bandFlat;
          ctx.fillRect(x, Y(jstHours(d.s.flatSunrise)), bw + 0.5, Y(jstHours(d.s.flatSunset)) - Y(jstHours(d.s.flatSunrise)));
        }
        ctx.fillStyle = C.band;
        for (const iv of d.s.intervals) {
          ctx.fillRect(x, Y(jstHours(iv.start)), bw + 0.5, Y(jstHours(iv.end)) - Y(jstHours(iv.start)));
        }
      });
      if (sel >= 0) {
        const x = xOf(sel, w, n);
        ctx.strokeStyle = C.sel; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
      }
    }
  };

  // タップで日付を選ぶ
  for (const c of [cHours, cBand]) {
    c.addEventListener('click', (e) => {
      if (!data) return;
      const r = c.getBoundingClientRect();
      const t = (e.clientX - r.left - pad.l) / (r.width - pad.l - pad.r);
      const i = Math.min(data.length - 1, Math.max(0, Math.floor(t * data.length)));
      store.set({ date: data[i].ymd });
    });
  }

  const update = async () => {
    const s = store.get();
    if (!s.horizon) {
      data = null;
      status.textContent = '山の稜線の計算が終わると、年間の日照を計算します。';
      setup(cHours, 200);
      setup(cBand, 240);
      return;
    }
    const k = `${s.place.lat},${s.place.lon},${s.date.y}`;
    if (k === key && data) {
      draw();
      return;
    }
    key = k;
    const run = ++running;
    status.textContent = '年間の日照を計算中… 0 / 365';
    const result = await yearSunshine(s.date.y, s.place.lat, s.place.lon, s.horizon, {
      onChunk: async (done) => {
        if (run === running) status.textContent = `年間の日照を計算中… ${done} / 365`;
        await new Promise((r) => setTimeout(r, 0));
      },
    });
    if (run !== running) return;
    data = result;
    const total = result.reduce((a, d) => a + d.s.minutes, 0);
    const flatTotal = result.reduce((a, d) => a + d.s.flatMinutes, 0);
    const winter = result.filter((d) => d.ymd.m === 12 || d.ymd.m === 1);
    const shadowDays = result.filter((d) => d.s.minutes === 0).length;
    status.textContent =
      `${s.date.y}年の日照時間の合計: 山を考慮 ${Math.round(total / 60)}時間 ／ 平地 ${Math.round(flatTotal / 60)}時間（${Math.round((total / flatTotal) * 100)}%）` +
      `\n12月・1月の平均: ${(winter.reduce((a, d) => a + d.s.minutes, 0) / winter.length / 60).toFixed(1)}時間/日` +
      (shadowDays ? `\n一日中山の陰になる日: ${shadowDays}日` : '');
    draw();
  };
  store.subscribe(() => void update());
  window.addEventListener('resize', draw);
  void update();
}
