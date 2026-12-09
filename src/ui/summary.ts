import { daySunshine, formatMinutes } from '../core/sunshine';
import { formatJstHm } from '../core/time';
import { store } from '../state';

/** 選んだ日の日照サマリー（平地と、山を考慮した場合） */
export function renderSummary(parent: HTMLElement): void {
  const el = document.createElement('section');
  el.className = 'card';
  el.innerHTML = `<h2>日照サマリー</h2><p class="detail summary-status"></p><div class="summary"></div>
    <p class="hint">山の稜線は国土地理院の標高データ（地面の高さ）から計算しています。木や建物は含みません。日照時間は晴れていた場合の値です。</p>`;
  parent.appendChild(el);
  const status = el.querySelector<HTMLParagraphElement>('.summary-status')!;
  const box = el.querySelector<HTMLDivElement>('.summary')!;

  const render = () => {
    const s = store.get();
    const { lat, lon } = s.place;
    const d = daySunshine(s.date, lat, lon, s.horizon);
    const title = `${s.date.y}年${s.date.m}月${s.date.d}日`;
    const flatRow = `<tr><th>平地</th><td>${formatJstHm(d.flatSunrise)}</td><td>${formatJstHm(d.flatSunset)}</td><td>${formatMinutes(d.flatMinutes)}</td></tr>`;
    if (!s.horizon) {
      status.textContent = s.horizonStatus === 'error' ? `山の稜線を計算できませんでした: ${s.horizonError}` : '山の稜線を計算中です。終わると山を考慮した時刻が出ます。';
      box.innerHTML = `<p class="summary-date">${title}</p><table class="times"><thead><tr><th></th><th>日の出</th><th>日の入り</th><th>日照時間</th></tr></thead><tbody>${flatRow}</tbody></table>`;
      return;
    }
    status.textContent = '';
    const lost = d.flatMinutes - d.minutes;
    const mtRow = `<tr class="em"><th>山を考慮</th><td>${formatJstHm(d.firstLight)}</td><td>${formatJstHm(d.lastLight)}</td><td>${formatMinutes(d.minutes)}</td></tr>`;
    const gaps =
      d.intervals.length > 1
        ? `<p class="hint">途中で山の陰に入る時間があります: ${d.intervals
            .slice(0, -1)
            .map((iv, i) => `${formatJstHm(iv.end)}〜${formatJstHm(d.intervals[i + 1].start)}`)
            .join('、')}</p>`
        : '';
    box.innerHTML = `<p class="summary-date">${title}</p>
      ${d.minutes === 0 ? '<p class="big">この日は一日中、山の陰で日が当たりません</p>' : `<p class="big">日が差すのは <b>${formatJstHm(d.firstLight)}</b>、山に隠れるのは <b>${formatJstHm(d.lastLight)}</b></p>`}
      <table class="times"><thead><tr><th></th><th>日が差す</th><th>日が隠れる</th><th>日照時間</th></tr></thead><tbody>${mtRow}${flatRow}</tbody></table>
      <p class="hint">山の影響で平地より ${formatMinutes(Math.max(0, lost))} 短くなります。</p>${gaps}`;
  };
  store.subscribe(render);
  render();
}
