import './style.css';
import { renderDiagnostics } from './ui/diagnostics';
import { renderAttribution } from './ui/attribution';

const app = document.querySelector<HTMLDivElement>('#app')!;
renderDiagnostics(app);
renderAttribution(document.body);
