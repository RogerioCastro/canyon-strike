import { DEFAULT_SETTINGS, saveSettings, type Settings } from './settings';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * Tela de opções. Lê e escreve o objeto de preferências, salva a cada mudança
 * e avisa o jogo (`onChange`) para aplicar na hora.
 */
export class OptionsScreen {
  private root = $('screen-options');
  private open_ = false;
  /** Tela que estava aberta antes (menu ou pausa), para voltar a ela. */
  private returnTo: string | null = null;
  onChange: (s: Settings) => void = () => {};
  onClose: (returnTo: string | null) => void = () => {};

  constructor(private settings: Settings) {
    this.slider('opt-volume', () => this.settings.volume * 100, (v) => (this.settings.volume = v / 100));
    this.slider('opt-music', () => this.settings.musicVolume * 100, (v) => (this.settings.musicVolume = v / 100));
    this.slider('opt-mouse-steer', () => this.settings.mouseSteer * 100, (v) => (this.settings.mouseSteer = v / 100));
    this.slider('opt-mouse-throttle', () => this.settings.mouseThrottle * 100, (v) => (this.settings.mouseThrottle = v / 100));
    this.slider('opt-touch-steer', () => this.settings.touchSteer * 100, (v) => (this.settings.touchSteer = v / 100));
    this.slider('opt-touch-throttle', () => this.settings.touchThrottle * 100, (v) => (this.settings.touchThrottle = v / 100));
    this.slider('opt-cam-pitch', () => this.settings.cameraPitch, (v) => (this.settings.cameraPitch = v), '°');
    this.slider('opt-cam-distance', () => this.settings.cameraDistance, (v) => (this.settings.cameraDistance = v), ' m');
    this.toggle('opt-muted', () => !this.settings.muted, (on) => (this.settings.muted = !on), 'LIGADO', 'DESLIGADO');
    this.toggle('opt-sector-report', () => this.settings.showSectorReport, (on) => (this.settings.showSectorReport = on), 'EXIBIR', 'OCULTAR');
    this.toggle('opt-invert', () => this.settings.invertY, (on) => (this.settings.invertY = on), 'SIM', 'NÃO');

    const quality = $('opt-quality');
    quality.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b?.dataset.value) return;
      this.settings.quality = b.dataset.value as Settings['quality'];
      this.changed();
    });

    $('opt-reset').addEventListener('click', () => {
      Object.assign(this.settings, DEFAULT_SETTINGS);
      this.changed();
    });
    $('opt-back').addEventListener('click', () => this.close());
    // Cliques e toques aqui dentro não podem começar/continuar a partida por trás.
    for (const type of ['mousedown', 'pointerdown'] as const) this.root.addEventListener(type, (e) => e.stopPropagation());
  }

  get isOpen(): boolean {
    return this.open_;
  }

  open(returnTo: string | null): void {
    this.returnTo = returnTo;
    this.open_ = true;
    this.render();
    this.root.classList.remove('hidden');
    $('opt-back').focus({ preventScroll: true });
  }

  close(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.root.classList.add('hidden');
    this.onClose(this.returnTo);
  }

  /** Atualiza a tela a partir das preferências (ex.: depois do M ou de restaurar o padrão). */
  render(): void {
    for (const r of this.renders) r();
  }

  private renders: (() => void)[] = [
    () => {
      for (const b of $('opt-quality').querySelectorAll('button')) b.classList.toggle('on', b.dataset.value === this.settings.quality);
    },
  ];

  private changed(): void {
    saveSettings(this.settings);
    this.render();
    this.onChange(this.settings);
  }

  private slider(id: string, get: () => number, set: (v: number) => void, unit = '%'): void {
    const input = $<HTMLInputElement>(id);
    const out = $<HTMLOutputElement>(`${id}-out`);
    this.renders.push(() => {
      input.value = String(Math.round(get()));
      out.textContent = `${Math.round(get())}${unit}`;
    });
    input.addEventListener('input', () => {
      set(Number(input.value));
      this.changed();
    });
  }

  private toggle(id: string, get: () => boolean, set: (on: boolean) => void, onText: string, offText: string): void {
    const b = $(id);
    this.renders.push(() => {
      b.textContent = get() ? onText : offText;
      b.classList.toggle('on', get());
    });
    b.addEventListener('click', () => {
      set(!get());
      this.changed();
    });
  }
}
