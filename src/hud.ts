import { CONFIG } from './config';

const FUEL_SEGMENTS = 18;
const JET_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.5l1.6 6.2 8.4 6.1v2l-8.2-2.6-.6 5.1 2.6 2v1.7L12 21l-3.8 1v-1.7l2.6-2-.6-5.1L2 15.8v-2l8.4-6.1z"/></svg>`;
const BOMB_ICON = `<svg viewBox="0 0 12 24" aria-hidden="true"><path fill="currentColor" d="M6 2c2.2 0 3.6 3 3.6 7.5V15H2.4V9.5C2.4 5 3.8 2 6 2zM2.4 16h7.2l1.6 5H.8z"/></svg>`;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const formatScore = (n: number) => {
  const s = String(Math.floor(n)).padStart(6, '0');
  return `${s.slice(0, -3)},${s.slice(-3)}`;
};

export interface SectorReport {
  index: number;
  /** Setor ainda não concluído (mostrado na pausa antes da primeira ponte). */
  inProgress: boolean;
  name: string;
  points: number;
  kills: number;
  depots: { total: number; intact: number };
  bombsUsed: number;
  fuelAdded: number;
  seconds: number;
  deaths: number;
  previousRecord: number;
  isRecord: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export class Hud {
  private root = $('hud');
  private score = $('hud-score');
  private hiscore = $('hud-hiscore');
  private stage = $('hud-stage');
  private sector = $('hud-sector');
  private lastSector = '';
  private lives = $('hud-lives');
  private fuelBar = $('hud-fuel');
  private bombs = $('hud-bombs');
  private speedFill = $('hud-speed-fill');
  private speedLever = $('hud-speed-lever');
  private warning = $('hud-warning') as unknown as SVGElement;
  private toast = $('toast');
  private report = $('sector-report');
  private segments: HTMLDivElement[] = [];
  private toastTimer = 0;
  private last = { score: -1, hi: -1, stage: -1, lives: -1, bombs: -1, fuelOn: -1, critical: false, warn: '' };

  constructor() {
    for (let i = 0; i < FUEL_SEGMENTS; i++) {
      const seg = document.createElement('div');
      seg.className = 'seg';
      this.fuelBar.appendChild(seg);
      this.segments.push(seg);
    }
    this.bombs.innerHTML = `${BOMB_ICON}<span class="value">x 0</span>`;
  }

  private threat = $('threat-marker');

  /** Base do painel superior (px), para saber o que está escondido atrás dele. */
  topPanelBottom(): number {
    return (this.root.querySelector('.panel-top') as HTMLElement | null)?.getBoundingClientRect().bottom ?? 0;
  }

  /** Marcador de ameaça na borda superior: posição horizontal em px, ou null para esconder. */
  threatAt(px: number | null): void {
    this.threat.classList.toggle('hidden', px === null);
    if (px !== null) this.threat.style.left = `${px.toFixed(0)}px`;
  }

  /** Quadro de resultado do setor (null esconde). `animate` faz a entrada deslizando. */
  sectorReport(r: SectorReport | null, animate = true): void {
    if (!r) {
      this.report.classList.remove('show');
      this.report.classList.add('hidden');
      return;
    }
    const time = `${Math.floor(r.seconds / 60)}:${pad2(Math.floor(r.seconds % 60))}`;
    const rows: [string, string][] = [
      ['Pontos no setor', formatScore(r.points)],
      ['Inimigos abatidos', String(r.kills)],
      ['Depósitos preservados', r.depots.total > 0 ? `${r.depots.intact} de ${r.depots.total}` : '—'],
      ['Bombas usadas', String(r.bombsUsed)],
      ['Combustível abastecido', `${Math.round(r.fuelAdded * 100)}%`],
      ['Tempo', time],
      ['Vidas perdidas', String(r.deaths)],
    ];
    const name = r.name.replace(/ SECTOR$/, '');
    const record = r.inProgress
      ? `<div class="sr-record">Recorde do setor: ${r.previousRecord > 0 ? formatScore(r.previousRecord) : '—'}</div>`
      : r.isRecord
      ? `<div class="sr-record new">NOVO RECORDE DO SETOR${r.previousRecord > 0 ? ` <span>(antes ${formatScore(r.previousRecord)})</span>` : ''}</div>`
      : `<div class="sr-record">Recorde do setor: ${formatScore(r.previousRecord)}</div>`;
    this.report.innerHTML =
      `<div class="sr-title">SETOR ${pad2(r.index)} ${r.inProgress ? 'EM ANDAMENTO' : 'CONCLUÍDO'}</div>` +
      `<div class="sr-sub">${name}${r.deaths === 0 && !r.inProgress ? ' · <span class="sr-perfect">SEM PERDER VIDAS</span>' : ''}</div>` +
      `<table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>` +
      record;
    this.report.classList.remove('hidden');
    this.report.classList.toggle('no-anim', !animate);
    if (animate) {
      // Reinicia a animação de entrada.
      this.report.classList.remove('show');
      void this.report.offsetWidth;
    }
    this.report.classList.add('show');
  }

  show(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  update(state: {
    score: number;
    hiScore: number;
    stage: number;
    /** Nome do ambiente atual (ex.: CANYON SECTOR). */
    sector: string;
    lives: number;
    bombs: number;
    fuel: number;
    /** Velocidade atual, 0 (mínima) a 1 (máxima). */
    speed: number;
    /** Posição da alavanca do mouse (0 a 1) ou null sem mouse capturado. */
    lever: number | null;
  }): void {
    const l = this.last;
    this.speedFill.style.height = `${(state.speed * 100).toFixed(1)}%`;
    this.speedLever.classList.toggle('on', state.lever !== null);
    if (state.lever !== null) this.speedLever.style.bottom = `${(state.lever * 100).toFixed(1)}%`;
    if (state.score !== l.score) this.score.textContent = formatScore((l.score = state.score));
    if (state.hiScore !== l.hi) this.hiscore.textContent = formatScore((l.hi = state.hiScore));
    if (state.sector !== this.lastSector) this.sector.textContent = `(${(this.lastSector = state.sector)})`;
    if (state.stage !== l.stage) this.stage.textContent = String((l.stage = state.stage)).padStart(2, '0');

    if (state.lives !== l.lives) {
      l.lives = state.lives;
      // Ícone único + contador: evita a ambiguidade "4 ícones x3" da referência.
      this.lives.innerHTML = `${JET_ICON}<span class="value">x ${Math.max(0, state.lives)}</span>`;
    }

    if (state.bombs !== l.bombs) {
      const gained = l.bombs >= 0 && state.bombs > l.bombs;
      l.bombs = state.bombs;
      this.bombs.querySelector('span')!.textContent = `x ${state.bombs}`;
      this.bombs.classList.toggle('empty', state.bombs === 0);
      if (gained) {
        this.bombs.classList.remove('pulse');
        void this.bombs.offsetWidth; // reinicia a animação
        this.bombs.classList.add('pulse');
      }
    }

    const on = Math.ceil(state.fuel * FUEL_SEGMENTS - 1e-6);
    if (on !== l.fuelOn) {
      l.fuelOn = on;
      this.segments.forEach((seg, i) => seg.classList.toggle('on', i < on));
    }
    const critical = state.fuel < CONFIG.fuel.criticalThreshold;
    if (critical !== l.critical) {
      l.critical = critical;
      this.fuelBar.classList.toggle('critical', critical);
    }
    const warn = critical ? 'on fast' : state.fuel < CONFIG.fuel.lowThreshold ? 'on' : '';
    if (warn !== l.warn) {
      l.warn = warn;
      this.warning.setAttribute('class', `warning ${warn}`);
    }
  }

  flash(text: string, seconds = 2): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toast.classList.remove('show'), seconds * 1000);
  }
}
