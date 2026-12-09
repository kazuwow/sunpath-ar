import './style.css';
import { renderAttribution } from './ui/attribution';
import { renderDiagnostics } from './ui/diagnostics';
import { renderLocationPanel, setPlace } from './ui/locationPanel';
import { renderPvPanel } from './ui/pvPanel';
import { renderSkyChart } from './ui/skyChart';
import { renderSummary } from './ui/summary';
import { renderYearChart } from './ui/yearChart';
import { store } from './state';

const app = document.querySelector<HTMLDivElement>('#app')!;

function renderHome(): void {
  const main = document.createElement('main');
  main.innerHTML = `<h1>日照AR</h1>
<p class="lead">太陽の通り道と地平線を重ねて、日が差す時間を確かめます。<a href="#diag">診断ページ</a></p>`;
  app.appendChild(main);
  renderLocationPanel(main);
  renderSkyChart(main);
  renderSummary(main);
  renderYearChart(main);
  renderPvPanel(main);
  const p = store.get().place;
  void setPlace(p.name, p.lat, p.lon);
}

function route(): void {
  app.innerHTML = '';
  if (location.hash === '#diag') {
    renderDiagnostics(app);
    const back = document.createElement('p');
    back.innerHTML = '<a href="#">← 日照AR に戻る</a>';
    app.querySelector('main')?.prepend(back);
  } else {
    renderHome();
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => location.reload());
route();
renderAttribution(document.body);
