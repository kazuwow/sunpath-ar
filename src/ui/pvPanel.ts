import './pv.css';
import { bestOrientation, DEFAULT_ARRAY, monthlyYield, type ArrayParams, type MonthYield } from '../core/pv/array';
import { nearestStation } from '../core/pv/climate';
import {
  daySunSamples,
  DEFAULT_SYSTEM,
  loadProfile,
  monthLoad,
  rowPitch,
  runYear,
  seasonAverage,
  sizeArray,
  sizeBattery,
  type LoadShape,
  type MonthRun,
  type SystemParams,
} from '../core/pv/offgrid';
import { prepareSky, STEP_MIN, STEPS_PER_DAY, type SkyYear } from '../core/pv/sky';
import { seasonDates } from '../core/sun';
import { store } from '../state';

/** 画面の入力（localStorage に保存する） */
interface Inputs {
  dailyLoad: number;
  loadShape: LoadShape;
  tilt: number;
  azimuth: number;
  winterExtraPct: number;
  summerExtraPct: number;
  autonomyDays: number;
  dodPct: number;
  marginPct: number;
  otherLossPct: number;
  inverterEffPct: number;
  batteryEffPct: number;
  panelW: number;
  panelLength: number;
  panelArea: number;
  peakW: number;
  fuelPerKWh: number;
  /** パネル容量を自分で決める場合[kW]（0 ならおすすめの値） */
  fixedKWp: number;
}

const DEFAULTS: Inputs = {
  dailyLoad: 5,
  loadShape: 'home',
  tilt: 30,
  azimuth: 180,
  winterExtraPct: 0,
  summerExtraPct: 0,
  autonomyDays: 2,
  dodPct: 90,
  marginPct: 20,
  otherLossPct: 10,
  inverterEffPct: 93,
  batteryEffPct: 95,
  panelW: 410,
  panelLength: 1.72,
  panelArea: 1.95,
  peakW: 1500,
  fuelPerKWh: 0.7,
  fixedKWp: 0,
};
const KEY = 'sunpath-pv-inputs-v1';

function loadInputs(): Inputs {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULTS, ...s };
  } catch {
    return { ...DEFAULTS };
  }
}

const MONTHS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const SUMMER = [6, 7, 8];
const WINTER = [12, 1, 2];
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const C = { gen: '#cc7a1f', flat: '#7d8b99', load: '#3f8fe0', grid: '#2c3845', text: '#98a6b4', sel: '#ffffff' };
const AZ_NAMES: Array<[number, string]> = [
  [90, '東'], [112.5, '東南東'], [135, '南東'], [157.5, '南南東'], [180, '南'], [202.5, '南南西'], [225, '南西'], [247.5, '西南西'], [270, '西'],
];
const azName = (az: number) => AZ_NAMES.reduce((b, x) => (Math.abs(x[0] - az) < Math.abs(b[0] - az) ? x : b))[1];

const f1 = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '—');
const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '—');
const pct = (v: number) => (Number.isFinite(v) ? `${Math.round(v * 100)}%` : '—');

/** 太陽光発電（オフグリッド）の運用シミュレーション */
export function renderPvPanel(parent: HTMLElement): void {
  const el = document.createElement('section');
  el.className = 'card pv';
  const inp = loadInputs();
  const num = (k: keyof Inputs, label: string, step = 'any', unit = '') =>
    `<label>${label}${unit ? `（${unit}）` : ''}<input type="number" inputmode="decimal" step="${step}" data-k="${k}" value="${inp[k]}"></label>`;
  el.innerHTML = `<h2>太陽光発電シミュレーション <span class="badge">オフグリッド</span></h2>
    <p class="hint">山の稜線で日が遮られる時間を考えて、太陽光パネル・蓄電池だけで暮らす場合の発電と電気の過不足を見積もります。</p>
    <p class="detail pv-status"></p>
    <div class="grid2">
      ${num('dailyLoad', '1日の平均の消費量', '0.1', 'kWh')}
      <label>電気を使う時間帯<select data-k="loadShape">
        <option value="home">朝と夜が多い（一般家庭）</option>
        <option value="flat">一日中ほぼ同じ</option>
        <option value="daytime">昼が多い（作業場など）</option>
      </select></label>
      ${num('tilt', 'パネルの傾き', '1', '°')}
      <label>パネルの向き<select data-k="azimuth">
        ${AZ_NAMES.map(([a, n]) => `<option value="${a}">${n}</option>`).join('')}
      </select></label>
    </div>
    <details><summary>詳しい設定</summary>
      <div class="grid2">
        ${num('winterExtraPct', '冬(12〜2月)の消費の増減', '1', '%')}
        ${num('summerExtraPct', '夏(6〜8月)の消費の増減', '1', '%')}
        ${num('autonomyDays', '晴れなくても暮らせる日数', '0.5', '日')}
        ${num('dodPct', '蓄電池の使える深さ', '1', '%')}
        ${num('marginPct', 'パネルの余裕', '1', '%')}
        ${num('otherLossPct', 'その他の損失', '1', '%')}
        ${num('inverterEffPct', 'インバーター効率', '1', '%')}
        ${num('batteryEffPct', '蓄電池の充放電効率', '1', '%')}
        ${num('panelW', 'パネル1枚の出力', '1', 'W')}
        ${num('panelArea', 'パネル1枚の面積', '0.01', 'm²')}
        ${num('panelLength', 'パネルの縦の長さ', '0.01', 'm')}
        ${num('peakW', '同時に使う最大の電力', '10', 'W')}
        ${num('fuelPerKWh', '発電機の燃料', '0.1', 'L/kWh')}
        ${num('fixedKWp', 'パネル容量を指定(0=おすすめ)', '0.1', 'kW')}
      </div>
      <button class="secondary pv-reset">初期値に戻す</button>
    </details>
    <div class="pv-out"></div>`;
  parent.appendChild(el);
  const status = el.querySelector<HTMLParagraphElement>('.pv-status')!;
  const out = el.querySelector<HTMLDivElement>('.pv-out')!;
  for (const s of el.querySelectorAll<HTMLSelectElement>('select[data-k]')) s.value = String(inp[s.dataset.k as keyof Inputs]);

  let sky: SkyYear | null = null;
  let skyKey = '';
  let running = 0;
  let best: ReturnType<typeof bestOrientation> | null = null;
  let selMonth = 0; // 0 = いちばん厳しい月
  let timer = 0;

  const readInputs = () => {
    for (const f of el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]')) {
      const k = f.dataset.k as keyof Inputs;
      if (k === 'loadShape') inp.loadShape = f.value as LoadShape;
      else {
        const v = Number(f.value);
        if (f.value !== '' && Number.isFinite(v)) (inp[k] as number) = v;
      }
    }
    localStorage.setItem(KEY, JSON.stringify(inp));
  };
  el.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      readInputs();
      compute();
    }, 250);
  });
  el.querySelector('.pv-reset')!.addEventListener('click', () => {
    Object.assign(inp, DEFAULTS);
    for (const f of el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]')) f.value = String(inp[f.dataset.k as keyof Inputs]);
    localStorage.setItem(KEY, JSON.stringify(inp));
    compute();
  });

  const params = (): { arr: ArrayParams; sys: SystemParams } => ({
    arr: { ...DEFAULT_ARRAY, tilt: clamp(inp.tilt, 0, 90), azimuth: inp.azimuth, otherLoss: clamp(inp.otherLossPct, 0, 90) / 100 },
    sys: {
      ...DEFAULT_SYSTEM,
      dailyLoad: Math.max(0, inp.dailyLoad),
      loadShape: inp.loadShape,
      winterExtra: inp.winterExtraPct / 100,
      summerExtra: inp.summerExtraPct / 100,
      autonomyDays: Math.max(0, inp.autonomyDays),
      dod: clamp(inp.dodPct, 10, 100) / 100,
      arrayMargin: Math.max(0, inp.marginPct) / 100,
      inverterEff: clamp(inp.inverterEffPct, 50, 100) / 100,
      batteryEff: clamp(inp.batteryEffPct, 50, 100) / 100,
    },
  });

  const update = async () => {
    const s = store.get();
    const horizonDone = s.horizonStatus === 'ok' || s.horizonStatus === 'error' || s.elevationStatus === 'error';
    if (!horizonDone || s.elevationStatus === 'loading') {
      status.textContent = '山の稜線の計算が終わると、発電量を計算します。';
      return;
    }
    const k = `${s.place.lat},${s.place.lon},${s.date.y},${s.horizonStatus},${s.elevationStatus}`;
    if (k === skyKey && sky) return;
    skyKey = k;
    const run = ++running;
    sky = null;
    best = null;
    out.innerHTML = '';
    const { station, km } = nearestStation(s.place.lat, s.place.lon);
    status.textContent = '発電量を計算中… 0 / 12か月';
    const result = await prepareSky({
      year: s.date.y,
      lat: s.place.lat,
      lon: s.place.lon,
      elevation: s.elevation?.elevation ?? station.elevation,
      station,
      horizon: s.horizon,
      onMonth: async (m) => {
        if (run === running) status.textContent = `発電量を計算中… ${m} / 12か月`;
        await new Promise((r) => setTimeout(r, 0));
      },
    });
    if (run !== running) return;
    sky = result;
    status.textContent =
      `日射・気温: 気象庁 ${station.name}の平年値（約${Math.round(km)}km先）` +
      (s.horizon ? '' : '\n山の稜線が計算できなかったため、山がないものとして計算しています。');
    compute();
    // おすすめの傾き・向き（少し重いので後から）
    setTimeout(() => {
      if (run !== running || !sky) return;
      const { arr, sys } = params();
      best = bestOrientation(sky, arr, ALL.map((m) => monthLoad(sys, m) / Math.max(1e-9, sys.dailyLoad)));
      compute();
    }, 50);
  };

  const compute = () => {
    if (!sky) return;
    const s = store.get();
    const { arr, sys } = params();
    const ys = monthlyYield(sky, arr, true);
    const flatYs = monthlyYield(sky, arr, false);
    const size = sizeArray(ys, sys);
    const kWp = inp.fixedKWp > 0 ? inp.fixedKWp : size.recommended;
    const panels = Number.isFinite(kWp) ? Math.ceil((kWp * 1000) / Math.max(1, inp.panelW)) : NaN;
    const bat = sizeBattery(ys, kWp, sys);
    const runs = runYear(ys, kWp, bat.usable, sys);
    const flatRuns = runYear(flatYs, kWp, bat.usable, sys);
    const worst = size.worstMonth;
    const sel = selMonth || worst;
    const solstice = seasonDates(s.date.y, s.place.lat, s.place.lon).winter;
    const rows = rowPitch(daySunSamples(solstice, s.place.lat, s.place.lon, sky.horizon), arr.tilt, arr.azimuth, inp.panelLength);
    const inverterW = Math.ceil((inp.peakW * 1.25) / 100) * 100;

    const season = (months: number[]) => {
      const a = seasonAverage(runs, months);
      const fl = seasonAverage(flatRuns, months);
      const sun = months.reduce((t, m) => t + ys[m - 1].sunHours * ys[m - 1].days, 0) / a.days;
      return { ...a, mountainLoss: 1 - a.generation / Math.max(1e-9, fl.generation), sun, fuel: a.shortfall * inp.fuelPerKWh };
    };
    const sA = season(ALL), sS = season(SUMMER), sW = season(WINTER);
    const kwpCell = (v: number) => (Number.isFinite(v) ? `${f2(v)} kW <small>（${Math.ceil((v * 1000) / Math.max(1, inp.panelW))}枚）</small>` : '発電できません');
    const fixed = inp.fixedKWp > 0;

    out.innerHTML = `
      <h3>パネルと蓄電池の規模</h3>
      <div class="kpis">
        <div class="kpi"><div class="k">${fixed ? '指定したパネル容量' : 'おすすめのパネル容量'}</div><div class="v">${f2(kWp)}<small>kW</small></div>
          <div class="s">${inp.panelW}Wのパネル ${panels}枚・約${f1(panels * inp.panelArea)}m²</div></div>
        <div class="kpi"><div class="k">蓄電池（定格容量）</div><div class="v">${f1(bat.nominal)}<small>kWh</small></div>
          <div class="s">使える量 ${f1(bat.usable)}kWh・48V系で約${Math.round((bat.nominal * 1000) / 51.2)}Ah</div></div>
        <div class="kpi"><div class="k">インバーター</div><div class="v">${(inverterW / 1000).toFixed(1)}<small>kW以上</small></div>
          <div class="s">最大${inp.peakW}Wの1.25倍（モーター類は起動時に数倍）</div></div>
        <div class="kpi"><div class="k">いちばん厳しい月</div><div class="v">${worst}<small>月</small></div>
          <div class="s">発電 ${f2(ys[worst - 1].dailyKWhPerKWp)}kWh/kW/日</div></div>
      </div>
      <table class="times"><thead><tr><th>どの時期をまかなうか</th><th class="num">必要なパネル</th></tr></thead><tbody>
        <tr><th>1年の合計で釣り合う（理論値）</th><td class="num">${kwpCell(size.annual)}</td></tr>
        <tr><th>夏（6〜8月）をまかなう</th><td class="num">${kwpCell(size.summer)}</td></tr>
        <tr><th>冬（12〜2月）をまかなう</th><td class="num">${kwpCell(size.winter)}</td></tr>
        <tr class="em"><th>一年中まかなう（${worst}月が基準）</th><td class="num">${kwpCell(size.allYear)}</td></tr>
        <tr><th>　＋余裕${inp.marginPct}%（おすすめ）</th><td class="num">${kwpCell(size.recommended)}</td></tr>
      </tbody></table>
      <p class="hint">「1年の合計で釣り合う」は夏の余りを冬に回せる場合の値で、蓄電池だけのオフグリッドでは足りません。蓄電池は「1晩で使う量 ${f1(bat.nightly)}kWh」と「${inp.autonomyDays}日分 ${f1(bat.autonomy)}kWh」の大きいほう。</p>

      <h3>時期ごとの運用（1日平均）</h3>
      <div class="scroll"><table class="times"><thead><tr><th></th><th class="num">年間</th><th class="num">夏 6〜8月</th><th class="num">冬 12〜2月</th></tr></thead><tbody>
        ${seasonRow('発電量', [sA, sS, sW], (x) => `${f1(x.generation)} kWh`)}
        ${seasonRow('消費量', [sA, sS, sW], (x) => `${f1(x.load)} kWh`)}
        ${seasonRow('自給率', [sA, sS, sW], (x) => pct(x.selfSufficiency), 'em')}
        ${seasonRow('足りない分', [sA, sS, sW], (x) => (x.shortfall > 0.005 ? `<span class="neg">${f2(x.shortfall)} kWh</span>` : '0'))}
        ${seasonRow('発電機の燃料', [sA, sS, sW], (x) => (x.fuel > 0.005 ? `${f1(x.fuel * 30)} L/月` : '0'))}
        ${seasonRow('余る電気', [sA, sS, sW], (x) => `${f1(x.surplus)} kWh`)}
        ${seasonRow('山による発電の減少', [sA, sS, sW], (x) => pct(x.mountainLoss))}
        ${seasonRow('パネルに日が当たる時間', [sA, sS, sW], (x) => `${f1(x.sun)} 時間`)}
      </tbody></table></div>
      <p class="hint">「余る電気」は蓄電池が満タンで使い切れない分です。お湯をわかす・ポンプで水をくみ上げるなど、昼に使えば無駄になりません。</p>

      <h3>月ごとの発電と消費</h3>
      <div class="legend"><span><i style="background:${C.gen}"></i>発電（山を考慮）</span><span><i style="background:transparent;border:1.5px solid ${C.flat}"></i>山がない場合</span><span><i style="background:${C.load}"></i>消費</span></div>
      <div class="chart-wrap"><canvas data-c="month"></canvas></div>
      <p class="tip pv-tip"></p>
      <p class="chart-title">${sel}月の平均的な1日</p>
      <div class="legend"><span><i style="background:${C.gen}"></i>発電</span><span><i style="background:${C.load}"></i>消費</span></div>
      <div class="chart-wrap"><canvas data-c="day"></canvas></div>
      <p class="tip pv-daytip"></p>
      <details><summary>月ごとの表</summary><div class="scroll"><table class="times"><thead><tr><th>月</th><th class="num">発電</th><th class="num">山なし</th><th class="num">消費</th><th class="num">不足</th><th class="num">余り</th><th class="num">日照</th></tr></thead><tbody>
        ${runs
          .map(
            (r, i) => `<tr class="${r.month === worst ? 'worst' : ''}"><td>${MONTHS[i]}</td><td class="num">${f1(r.generation)}</td><td class="num">${f1(flatRuns[i].generation)}</td><td class="num">${f1(r.load)}</td><td class="num">${r.shortfall > 0.005 ? f2(r.shortfall) : '0'}</td><td class="num">${f1(r.surplus)}</td><td class="num">${f1(ys[i].sunHours)}h</td></tr>`,
          )
          .join('')}
      </tbody></table></div><p class="hint">単位は kWh/日（1日平均）。日照はパネルに直接日が当たる時間。</p></details>

      <h3>置き方のヒント</h3>
      <table class="times"><tbody>
        <tr><th>1年で発電が最も多い傾き</th><td class="num">${best ? `${best.annualTilt}°` : '計算中…'}</td></tr>
        <tr><th>冬に強い傾き・向き（オフグリッド向き）</th><td class="num">${best ? `${best.winterTilt}°・${azName(best.winterAzimuth)}` : '計算中…'}</td></tr>
        <tr><th>今の設定（${arr.tilt}°・${azName(arr.azimuth)}）の年間発電</th><td class="num">${Math.round(ys.reduce((a, y) => a + y.days * y.dailyKWhPerKWp, 0))} kWh/kW</td></tr>
        <tr><th>地面に何列も並べるときの列の間隔</th><td class="num">${f1(rows.pitch)} m</td></tr>
      </tbody></table>
      <p class="hint">冬に強い傾きは、いちばん発電の少ない月の発電が最も多くなる傾き。傾きを大きくすると雪も落ちやすくなります。列の間隔は、冬至の9〜15時（山に隠れている時間を除く）に前の列の影がかからない、列の前端から次の列の前端までの距離（パネルの縦 ${inp.panelLength}m）。</p>

      <details><summary>計算の前提と出典</summary><ul class="assume">
        <li>日射量・気温は気象庁の平年値（1991〜2020年）のうち、地点に最も近い観測所（${sky.station.name}）の月平均。観測所は平地なので、山による遮りはこのアプリの稜線で別に計算しています。気温は標高差で補正（100mで0.65℃）。</li>
        <li>各月の「平均的な天気の日」がくり返すとして計算。晴れの日はもっと多く、雨の日はほとんど発電しません。曇りや雨が続く日は蓄電池（${inp.autonomyDays}日分）で備える考え方です。</li>
        <li>直達光は、太陽が山の稜線より上にあるときだけ届くとしました。空からの散乱光は、山で隠れた空の分だけ減らしています（Hay-Davies モデル）。木や建物の影は含みません。</li>
        <li>散乱光の割合は Erbs ほか(1982)、1日の中の配分は Collares-Pereira & Rabl(1979)・Liu & Jordan(1960) の式。</li>
        <li>パネルの温度による低下 -0.35%/℃、その他の損失 ${inp.otherLossPct}%（汚れ・配線・経年など）、充電コントローラ 97%、インバーター ${inp.inverterEffPct}%、蓄電池の充放電 ${inp.batteryEffPct}%。</li>
        <li>推測を含む値: 家庭の時間帯の使い方の形、パネルの余裕20%、自立日数2日、発電機の燃料 0.7L/kWh、48V系（51.2V）の換算。お持ちの機器の値に変えてください。</li>
        <li>積雪で発電しない日は考えていません。</li>
      </ul></details>`;

    drawMonthChart(out.querySelector<HTMLCanvasElement>('[data-c=month]')!, runs, flatRuns, worst, sel, (m) => {
      selMonth = m;
      compute();
    });
    const r = runs[sel - 1];
    out.querySelector('.pv-tip')!.textContent =
      `${sel}月: 発電 ${f1(r.generation)}kWh・消費 ${f1(r.load)}kWh・山がない場合 ${f1(flatRuns[sel - 1].generation)}kWh（タップで月を選べます）`;
    drawDayChart(out.querySelector<HTMLCanvasElement>('[data-c=day]')!, ys[sel - 1], kWp, monthLoad(sys, sel), sys);
    const low = lowestSoc(r);
    out.querySelector('.pv-daytip')!.textContent = Number.isFinite(bat.usable) && bat.usable > 0
      ? `蓄電池がいちばん減るのは ${low.hour} ごろ（残り約${Math.round((low.soc / bat.usable) * 100)}%）。発電が消費を上回る昼の時間に、洗濯や充電をまとめると蓄電池の負担が減ります。`
      : '';
  };

  store.subscribe(() => void update());
  window.addEventListener('resize', () => compute());
  void update();
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function seasonRow<T>(label: string, xs: T[], fmt: (x: T) => string, cls = ''): string {
  return `<tr class="${cls}"><th>${label}</th>${xs.map((x) => `<td class="num">${fmt(x)}</td>`).join('')}</tr>`;
}

function lowestSoc(r: MonthRun): { hour: string; soc: number } {
  let i = 0;
  for (let s = 1; s < r.soc.length; s++) if (r.soc[s] < r.soc[i]) i = s;
  const min = i * STEP_MIN;
  return { hour: `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`, soc: r.soc[i] };
}

function setup(c: HTMLCanvasElement, h: number) {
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
}

function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function roundTop(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h);
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

const pad = { l: 44, r: 10, t: 10, b: 20 };

function drawMonthChart(c: HTMLCanvasElement, runs: MonthRun[], flat: MonthRun[], worst: number, sel: number, onPick: (m: number) => void) {
  const { ctx, w, h } = setup(c, 200);
  const max = niceMax(Math.max(...runs.map((r) => r.load), ...flat.map((r) => r.generation), ...runs.map((r) => r.generation)));
  const Y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const cw = (w - pad.l - pad.r) / 12;
  ctx.fillStyle = C.text;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
    ctx.fillText(`${+v.toFixed(1)}`, pad.l - 4, Y(v));
  }
  ctx.save();
  ctx.translate(10, pad.t + (h - pad.t - pad.b) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText('kWh/日', 0, 0);
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  runs.forEach((r, i) => {
    const x = pad.l + i * cw;
    const bw = Math.max(4, cw - 6);
    const bx = x + (cw - bw) / 2;
    if (r.month === sel) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(x, pad.t, cw, h - pad.t - pad.b);
    }
    // 山がない場合（枠だけ）
    ctx.strokeStyle = C.flat;
    ctx.lineWidth = 1.5;
    roundTop(ctx, bx + 0.75, Y(flat[i].generation) + 0.75, bw - 1.5, h - pad.b - Y(flat[i].generation) - 0.75, 4);
    ctx.stroke();
    // 山を考慮した発電
    ctx.fillStyle = C.gen;
    roundTop(ctx, bx + 2, Y(r.generation), bw - 4, h - pad.b - Y(r.generation), 4);
    ctx.fill();
    ctx.fillStyle = r.month === worst ? '#f2b84b' : C.text;
    ctx.fillText(String(r.month), x + cw / 2, h - pad.b + 5);
  });
  // 消費（線と点）
  ctx.strokeStyle = C.load;
  ctx.lineWidth = 2;
  ctx.beginPath();
  runs.forEach((r, i) => {
    const x = pad.l + (i + 0.5) * cw;
    if (i) ctx.lineTo(x, Y(r.load));
    else ctx.moveTo(x, Y(r.load));
  });
  ctx.stroke();
  runs.forEach((r, i) => {
    ctx.fillStyle = C.load;
    ctx.strokeStyle = '#1a222c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pad.l + (i + 0.5) * cw, Y(r.load), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
  c.onclick = (e) => {
    const rect = c.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left - pad.l) / ((rect.width - pad.l - pad.r) / 12));
    if (i >= 0 && i < 12) onPick(i + 1);
  };
}

function drawDayChart(c: HTMLCanvasElement, y: MonthYield, kWp: number, load: number, sys: SystemParams) {
  const { ctx, w, h } = setup(c, 160);
  const lp = loadProfile(load, sys.loadShape);
  const gen = Array.from(y.profile, (v) => v * kWp);
  const max = niceMax(Math.max(...gen, ...lp));
  const X = (s: number) => pad.l + (s / STEPS_PER_DAY) * (w - pad.l - pad.r);
  const Y = (v: number) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  ctx.fillStyle = C.text;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 2; i++) {
    const v = (max / 2) * i;
    ctx.strokeStyle = C.grid;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.l, Y(v)); ctx.lineTo(w - pad.r, Y(v)); ctx.stroke();
    ctx.fillText(`${+v.toFixed(2)}kW`, pad.l - 4, Y(v));
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let hr = 0; hr <= 24; hr += 3) {
    const x = X((hr * 60) / STEP_MIN);
    ctx.strokeStyle = C.grid;
    ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, h - pad.b); ctx.stroke();
    ctx.fillText(`${hr}時`, x, h - pad.b + 5);
  }
  // 発電（面）
  ctx.fillStyle = C.gen;
  ctx.beginPath();
  ctx.moveTo(X(0), Y(0));
  gen.forEach((v, s) => ctx.lineTo(X(s + 0.5), Y(v)));
  ctx.lineTo(X(STEPS_PER_DAY), Y(0));
  ctx.closePath();
  ctx.fill();
  // 消費（線）
  ctx.strokeStyle = C.load;
  ctx.lineWidth = 2;
  ctx.beginPath();
  lp.forEach((v, s) => (s ? ctx.lineTo(X(s + 0.5), Y(v)) : ctx.moveTo(X(0), Y(v))));
  ctx.stroke();
}
