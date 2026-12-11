/**
 * Trilha sonora gerada em tempo real (Web Audio), sem arquivos de áudio.
 *
 * - Sequenciador em semicolcheias com relógio do próprio áudio: agenda as notas um pouco à frente
 *   (lookahead), então o tempo não oscila com a taxa de quadros do jogo.
 * - Um tema por ambiente (escala, andamento, harmonia, padrões e timbres próprios).
 * - Melodias e variações geradas com sorteio de semente fixa por tema e frase: as frases se repetem
 *   no formato A A B A, como numa música composta, sem soar como um loop curto.
 * - Camadas por intensidade: 0 = pad e baixo; 1 = + bumbo e chimbal; 2 = + caixa e arpejo; 3 = + melodia.
 *   Camadas novas só entram no começo do compasso.
 */

export type MusicMode = 'menu' | 'play' | 'pause' | 'gameover';

type Wave = OscillatorType;

interface Theme {
  /** Andamento em batidas por minuto. */
  bpm: number;
  /** Nota MIDI da tônica (oitava do baixo). */
  root: number;
  /** Escala de 7 notas, em semitons a partir da tônica. */
  scale: number[];
  /** Acordes por compasso (graus da escala, 0 = tônica), ciclo de 4. */
  chords: number[];
  /** Baixo por semicolcheia: 'R' tônica do acorde, '5' quinta, 'O' oitava, '.' pausa. */
  bass: string;
  kick: string;
  snare: string;
  hat: string;
  /** Percussão extra (tons) na intensidade máxima; vazio = nenhuma. */
  toms: string;
  /** Arpejo: índices nas notas do acorde (0–5, duas oitavas), '.' pausa. */
  arp: string;
  bassWave: Wave;
  padWave: Wave;
  arpWave: Wave;
  leadWave: Wave;
  /** Brilho do pad (frequência de corte, Hz). */
  padCutoff: number;
  /** Atraso das semicolcheias pares (0 = reto, 0.2 ≈ suingue leve). */
  swing: number;
  /** Notas da melodia preferidas (graus da escala); vazio = escala toda. */
  leadDegrees: number[];
}

// Temas originais. Escalas em semitons.
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const AEOLIAN = [0, 2, 3, 5, 7, 8, 10];
const PHRYGIAN_DOM = [0, 1, 4, 5, 7, 8, 10];

const THEMES: Record<string, Theme> = {
  // Fim de tarde no cânion: ré dórico, pulso firme.
  canyon: {
    bpm: 112,
    root: 38, // ré
    scale: DORIAN,
    chords: [0, 6, 3, 0],
    bass: 'R..R..R.R..5..O.',
    kick: 'x...x...x...x...',
    snare: '....x.......x...',
    hat: '..x...x...x...x.',
    toms: '',
    arp: '0.2.1.3.2.4.3.5.',
    bassWave: 'sawtooth',
    padWave: 'sawtooth',
    arpWave: 'triangle',
    leadWave: 'square',
    padCutoff: 1100,
    swing: 0,
    leadDegrees: [],
  },
  // Deserto vermelho: mi frígio dominante, mais rápido, arpejo "dedilhado".
  mesa: {
    bpm: 120,
    root: 40, // mi
    scale: PHRYGIAN_DOM,
    chords: [0, 1, 0, 6],
    bass: 'R.R..R.5R.R..O.5',
    kick: 'x..x..x.x..x..x.',
    snare: '....x.......x..x',
    hat: 'x.x.x.x.x.x.x.x.',
    toms: '',
    arp: '0.1.2.1.0.1.3.1.',
    bassWave: 'square',
    padWave: 'triangle',
    arpWave: 'sawtooth',
    leadWave: 'sawtooth',
    padCutoff: 900,
    swing: 0.12,
    leadDegrees: [0, 1, 2, 4, 5],
  },
  // Montanha fria: lá eólio, mais lento e aberto, arpejo de sino.
  alpine: {
    bpm: 100,
    root: 45, // lá
    scale: AEOLIAN,
    chords: [0, 5, 2, 6],
    bass: 'R.......R...5...',
    kick: 'x.......x.......',
    snare: '........x.......',
    hat: '....x.......x...',
    toms: '',
    arp: '0.2.4.2.1.3.5.3.',
    bassWave: 'triangle',
    padWave: 'sawtooth',
    arpWave: 'sine',
    leadWave: 'triangle',
    padCutoff: 1600,
    swing: 0,
    leadDegrees: [0, 2, 3, 4, 6],
  },
  // Selva: sol dórico, sincopado, tons e chimbal em semicolcheias.
  jungle: {
    bpm: 126,
    root: 43, // sol
    scale: DORIAN,
    chords: [0, 2, 6, 0],
    bass: 'R..R.5..R..O.R..',
    kick: 'x..x....x.x.....',
    snare: '....x..x....x...',
    hat: 'xxx.xxx.xxx.xxxx',
    toms: '..x....x..x...x.',
    arp: '0..2..1..3..2.4.',
    bassWave: 'square',
    padWave: 'triangle',
    arpWave: 'square',
    leadWave: 'square',
    padCutoff: 800,
    swing: 0.18,
    leadDegrees: [0, 2, 3, 4, 6],
  },
};

/** Gerador pseudoaleatório determinístico (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const STEPS_PER_BAR = 16;
const LOOKAHEAD = 0.15;

export class Music {
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  /** Saída da música: volume → filtro (abafa na pausa/menu) → mestre. */
  private bus!: GainNode;
  private duckGain!: GainNode;
  /** Volume por modo (mais baixo na pausa, no menu e no fim de jogo). */
  private modeGain!: GainNode;
  private filter!: BiquadFilterNode;
  private reverbSend!: GainNode;
  private timer = 0;

  private themeName = 'canyon';
  private pendingTheme: string | null = null;
  private mode: MusicMode = 'menu';
  private baseIntensity = 1;
  private boostUntil = 0;
  /** Camadas ativas no compasso atual (muda só no começo do compasso). */
  private layers = 0;
  private volume = 0.6;
  /** Quando true (som desligado), o relógio anda mas nenhuma nota é criada. */
  silent = false;

  private step = 0;
  private bar = 0;
  private nextTime = 0;
  private lead: (number | null)[][] = [];
  private leadKey = '';

  /** Liga a música ao contexto de áudio (chamado quando o navegador libera o som). */
  attach(ctx: AudioContext, out: AudioNode, reverb: AudioNode, noise: AudioBuffer): void {
    this.ctx = ctx;
    this.noise = noise;
    this.bus = ctx.createGain();
    this.duckGain = ctx.createGain();
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = 0.5;
    this.modeGain = ctx.createGain();
    this.bus.connect(this.duckGain).connect(this.modeGain).connect(this.filter).connect(out);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.35;
    this.reverbSend.connect(reverb);
    this.applyVolume();
    this.applyMode(true);
    this.nextTime = ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 25);
  }

  setVolume(v: number): void {
    this.volume = v;
    this.applyVolume();
  }

  /** Ambiente atual: a troca de tema acontece no começo do próximo compasso. */
  setTheme(name: string): void {
    if (!THEMES[name] || name === (this.pendingTheme ?? this.themeName)) return;
    this.pendingTheme = name;
  }

  setMode(mode: MusicMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.applyMode(false);
  }

  /** Intensidade base em jogo (0–3), normalmente pelo setor. */
  setIntensity(level: number): void {
    this.baseIntensity = Math.max(0, Math.min(3, level));
  }

  /** Sobe a intensidade por alguns segundos (ex.: jato inimigo vindo). */
  boost(seconds: number): void {
    if (!this.ctx) return;
    this.boostUntil = Math.max(this.boostUntil, this.ctx.currentTime + seconds);
  }

  /** Abaixa a música por um instante (queda do jato). */
  duck(): void {
    if (!this.ctx) return;
    const g = this.duckGain.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.25, t + 0.08);
    g.setTargetAtTime(1, t + 1.4, 0.5);
  }

  private applyVolume(): void {
    if (!this.ctx) return;
    // A música fica abaixo dos efeitos: 1,0 no menu de opções = 0,45 no mestre.
    this.bus.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.1);
  }

  private applyMode(immediate: boolean): void {
    if (!this.ctx) return;
    const cutoff = { menu: 2400, play: 16000, pause: 650, gameover: 1200 }[this.mode];
    const level = { menu: 0.8, play: 1, pause: 0.45, gameover: 0.6 }[this.mode];
    const t = this.ctx.currentTime;
    if (immediate) {
      this.filter.frequency.setValueAtTime(cutoff, t);
      this.modeGain.gain.setValueAtTime(level, t);
    } else {
      this.filter.frequency.setTargetAtTime(cutoff, t, 0.25);
      this.modeGain.gain.setTargetAtTime(level, t, 0.25);
    }
  }

  private targetLayers(): number {
    if (this.mode === 'menu') return 1;
    if (this.mode === 'gameover') return 0;
    if (this.mode === 'pause') return Math.min(this.layers, 1);
    const boosted = this.ctx && this.ctx.currentTime < this.boostUntil ? 1 : 0;
    return Math.min(3, this.baseIntensity + boosted);
  }

  // ---------- Sequenciador ----------

  private schedule(): void {
    const ctx = this.ctx!;
    // Aba escondida ou atraso grande: em vez de disparar tudo atrasado, pula para agora.
    if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + LOOKAHEAD) {
      this.playStep(this.nextTime);
      this.advance();
    }
  }

  private get theme(): Theme {
    return THEMES[this.themeName];
  }

  private stepDur(): number {
    return 60 / this.theme.bpm / 4;
  }

  private advance(): void {
    const th = this.theme;
    // Suingue: semicolcheias ímpares atrasam, as pares adiantam na mesma medida.
    const d = this.stepDur();
    const sw = th.swing * d;
    this.nextTime += this.step % 2 === 0 ? d + sw : d - sw;
    this.step++;
    if (this.step >= STEPS_PER_BAR) {
      this.step = 0;
      this.bar++;
    }
  }

  private playStep(t: number): void {
    if (this.step === 0) {
      if (this.pendingTheme) {
        this.themeName = this.pendingTheme;
        this.pendingTheme = null;
      }
      this.layers = this.targetLayers();
    }
    if (this.silent) return;
    const th = this.theme;
    const s = this.step;
    const L = this.layers;
    const barInCycle = this.bar % 4;
    const degree = th.chords[barInCycle];
    const chord = this.chordNotes(degree);
    const d = this.stepDur();
    // Seção de 8 compassos; o último compasso de cada seção tem virada na caixa.
    const fill = this.bar % 8 === 7 && s >= 12;

    // Pad: um acorde por compasso.
    if (s === 0) this.pad(t, chord, d * STEPS_PER_BAR, L === 0 ? 0.6 : 1);

    // Baixo.
    const b = th.bass[s];
    if (b !== '.') {
      const rootNote = th.root + th.scale[degree % 7] + (degree >= 7 ? 12 : 0);
      const note = b === 'R' ? rootNote : b === '5' ? rootNote + 7 : rootNote + 12;
      this.bassNote(t, note, d * (th.bass[s + 1] === '.' ? 1.8 : 0.9), L === 0 ? 0.6 : 1);
    }

    if (L >= 1) {
      if (th.kick[s] === 'x') this.kick(t);
      if (th.hat[s] === 'x') this.hat(t, s % 4 === 2 ? 0.12 : 0.04);
    }
    if (L >= 2) {
      if (th.snare[s] === 'x' || (fill && s % 2 === 1)) this.snare(t, fill ? 0.6 + (s - 12) * 0.1 : 1);
      const a = th.arp[s];
      if (a !== '.') this.arpNote(t, chord[Number(a)] + 12, d * 1.6);
    }
    if (L >= 3) {
      if (th.toms && th.toms[s] === 'x') this.tom(t, s < 8 ? 150 : 110);
      const n = this.leadFor(this.bar)[s];
      if (n !== null) this.leadNote(t, n, d * this.leadLength(s));
    }
  }

  /** Tríade + as mesmas notas uma oitava acima (6 notas), em MIDI, na região média. */
  private chordNotes(degree: number): number[] {
    const th = this.theme;
    const base = th.root + 12;
    const note = (k: number) => base + th.scale[(degree + k) % 7] + 12 * Math.floor((degree + k) / 7);
    const triad = [note(0), note(2), note(4)];
    return [...triad, ...triad.map((n) => n + 12)];
  }

  // ---------- Melodia gerada ----------

  /** Melodia do compasso: frases de 4 compassos no formato A A B A (8 frases distintas por tema). */
  private leadFor(bar: number): (number | null)[] {
    const phrase = Math.floor(bar / 4) % 4;
    const variant = phrase === 2 ? 1 : 0; // B na 3ª frase
    const key = `${this.themeName}:${variant}`;
    if (key !== this.leadKey) {
      this.lead = this.composePhrase(variant);
      this.leadKey = key;
    }
    return this.lead[bar % 4];
  }

  private composePhrase(variant: number): (number | null)[][] {
    const th = this.theme;
    const seed = [...this.themeName].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) + variant * 1013;
    const r = rng(seed);
    const allowed = th.leadDegrees.length ? th.leadDegrees : [0, 1, 2, 3, 4, 5, 6];
    const base = th.root + 24; // duas oitavas acima do baixo
    const toNote = (deg: number) => base + th.scale[((deg % 7) + 7) % 7] + 12 * Math.floor(deg / 7);
    const bars: (number | null)[][] = [];
    let pos = allowed[Math.floor(r() * allowed.length)];
    for (let b = 0; b < 4; b++) {
      const bar: (number | null)[] = new Array(STEPS_PER_BAR).fill(null);
      const chordDeg = th.chords[b];
      for (let s = 0; s < STEPS_PER_BAR; s += 2) {
        const strong = s % 4 === 0;
        // Mais notas nos tempos fortes; fim de frase (último compasso) mais espaçado.
        const p = (strong ? 0.85 : 0.45) * (b === 3 && s >= 8 ? 0.4 : 1);
        if (r() > p) continue;
        if (strong && r() < 0.6) {
          // Tempo forte: nota do acorde mais próxima da posição atual.
          const targets = [chordDeg, chordDeg + 2, chordDeg + 4, chordDeg + 7];
          pos = targets.reduce((best, x) => (Math.abs(x - pos) < Math.abs(best - pos) ? x : best), targets[0]);
        } else {
          // Passo pela escala (sobe ou desce 1–2 graus), puxando de volta para a região central.
          const dir = pos > 6 ? -1 : pos < 1 ? 1 : r() < 0.5 ? -1 : 1;
          pos += dir * (r() < 0.75 ? 1 : 2);
          if (!allowed.includes(((pos % 7) + 7) % 7)) pos += dir;
        }
        bar[s] = toNote(pos);
      }
      // Fecha a frase B na tônica, a A na quinta (pede continuação).
      if (b === 3) bar[8] = toNote(variant ? 7 : 4);
      bars.push(bar);
    }
    return bars;
  }

  private leadLength(s: number): number {
    // Nota dura até a próxima (máx. 4 semicolcheias).
    const bar = this.leadFor(this.bar);
    let n = 1;
    while (n < 4 && s + n < STEPS_PER_BAR && bar[s + n] === null) n++;
    return n * 0.95;
  }

  // ---------- Instrumentos ----------

  private env(g: GainNode, t: number, peak: number, attack: number, hold: number, release: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  }

  private osc(type: Wave, freq: number, t: number, stop: number, detune = 0): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.detune.value = detune;
    o.start(t);
    o.stop(stop);
    return o;
  }

  private pad(t: number, chord: number[], dur: number, level: number): void {
    const ctx = this.ctx!;
    const th = this.theme;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = th.padCutoff;
    f.Q.value = 0.7;
    g.connect(f);
    f.connect(this.bus);
    f.connect(this.reverbSend);
    this.env(g, t, 0.05 * level, Math.min(0.6, dur * 0.25), dur * 0.55, dur * 0.35);
    const end = t + dur * 1.15 + 0.1;
    for (const n of chord.slice(0, 3)) {
      for (const det of [-7, 7]) this.osc(th.padWave, midiHz(n), t, end, det).connect(g);
    }
  }

  private bassNote(t: number, note: number, dur: number, level: number): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 4;
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(180, t + dur);
    g.connect(f).connect(this.bus);
    this.env(g, t, 0.22 * level, 0.005, dur * 0.6, dur * 0.5);
    this.osc(this.theme.bassWave, midiHz(note), t, t + dur * 1.2 + 0.05).connect(g);
  }

  private arpNote(t: number, note: number, dur: number): void {
    const ctx = this.ctx!;
    const th = this.theme;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(th.arpWave === 'sawtooth' ? 3200 : 2400, t);
    f.frequency.exponentialRampToValueAtTime(500, t + dur);
    g.connect(f);
    f.connect(this.bus);
    f.connect(this.reverbSend);
    this.env(g, t, th.arpWave === 'sine' ? 0.09 : 0.05, 0.003, 0.01, dur);
    this.osc(th.arpWave, midiHz(note), t, t + dur + 0.05).connect(g);
    // Sino (alpine): parcial inarmônico leve.
    if (th.arpWave === 'sine') {
      const g2 = ctx.createGain();
      g2.gain.value = 0.25;
      g2.connect(g);
      this.osc('sine', midiHz(note) * 2.76, t, t + dur + 0.05).connect(g2);
    }
  }

  private leadNote(t: number, note: number, dur: number): void {
    const ctx = this.ctx!;
    const th = this.theme;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = th.leadWave === 'triangle' ? 5000 : 2200;
    g.connect(f);
    f.connect(this.bus);
    f.connect(this.reverbSend);
    this.env(g, t, th.leadWave === 'triangle' ? 0.09 : 0.045, 0.02, dur * 0.7, dur * 0.4 + 0.08);
    const o = this.osc(th.leadWave, midiHz(note), t, t + dur * 1.2 + 0.15);
    // Vibrato que entra depois do ataque.
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = 5.5;
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(midiHz(note) * 0.012, t + Math.min(0.25, dur));
    lfo.connect(depth).connect(o.frequency);
    lfo.start(t);
    lfo.stop(t + dur * 1.2 + 0.15);
    o.connect(g);
  }

  private kick(t: number): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.connect(this.bus);
    this.env(g, t, 0.55, 0.002, 0.02, 0.28);
    const o = this.osc('sine', 120, t, t + 0.35);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    o.connect(g);
  }

  private noiseHit(t: number, type: BiquadFilterType, freq: number, q: number, peak: number, decay: number, dest: AudioNode = this.bus): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    src.connect(f).connect(g).connect(dest);
    this.env(g, t, peak, 0.001, 0.005, decay);
    // Começa num ponto aleatório do buffer para cada golpe soar um pouco diferente.
    src.start(t, Math.random() * 1.5, decay + 0.05);
  }

  private snare(t: number, level: number): void {
    this.noiseHit(t, 'bandpass', 1900, 0.8, 0.32 * level, 0.16);
    const g = this.ctx!.createGain();
    g.connect(this.bus);
    this.env(g, t, 0.16 * level, 0.002, 0.01, 0.09);
    const o = this.osc('triangle', 200, t, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    o.connect(g);
  }

  private hat(t: number, decay: number): void {
    this.noiseHit(t, 'highpass', 5500, 0.7, decay > 0.08 ? 0.4 : 0.6, decay);
  }

  private tom(t: number, freq: number): void {
    const g = this.ctx!.createGain();
    g.connect(this.bus);
    this.env(g, t, 0.3, 0.002, 0.02, 0.22);
    const o = this.osc('sine', freq, t, t + 0.3);
    o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + 0.2);
    o.connect(g);
  }

  dispose(): void {
    window.clearInterval(this.timer);
  }
}
