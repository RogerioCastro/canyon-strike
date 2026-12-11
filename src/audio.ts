/**
 * Som sintetizado em tempo real (Web Audio), sem arquivos de áudio.
 *
 * - Motor: ruído filtrado (rugido) + dois osciladores levemente desafinados (assobio da turbina);
 *   a altura e o filtro seguem a aceleração.
 * - Efeitos curtos (tiro, explosão, respingo, bomba, coleta, alarme) são montados a cada disparo
 *   a partir de um único buffer de ruído; cada um some sozinho ao terminar.
 * - Volume de efeitos atenuado pela distância até o jato.
 *
 * O navegador só libera o áudio depois de um gesto do usuário: chame `unlock()` num clique ou tecla.
 */
import { Music } from './music';

export class Sound {
  /** Trilha sonora (fica pronta quando o áudio é liberado; antes disso guarda o estado pedido). */
  readonly music = new Music();
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private noise!: AudioBuffer;
  /** Ruído "marrom" (energia concentrada nos graves): base do rugido das explosões. */
  private brown!: AudioBuffer;
  /** Eco de cânion: reverberação gerada em código, alimentada pelas explosões. */
  private reverb!: GainNode;
  private shaper!: WaveShaperNode;
  private engine: { gain: GainNode; roarFilter: BiquadFilterNode; whine: OscillatorNode[]; whineGain: GainNode } | null = null;
  private alarmTimer = 0;
  private refuelTimer = 0;
  private muted = false;
  /** Volume geral (0–1), ajustável no painel. */
  volume = 0.8;

  get isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.build();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.music.silent = muted;
    this.applyVolume();
  }

  applyVolume(): void {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }

  private build(): void {
    const ctx = this.ctx!;
    // Compressor no fim: explosões juntas não estouram.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 5;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(comp);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    this.applyVolume();

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    // Ruído "rosado" aproximado: mais encorpado que o branco.
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      data[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    // Ruído marrom: integra ruído branco (cai ~6 dB por oitava).
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const bd = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      bd[i] = last * 3.5;
    }

    // Reverberação: resposta ao impulso de 2,8 s com pré-atraso (primeira reflexão nos paredões)
    // e cauda que perde agudos com o tempo, em estéreo descorrelacionado.
    const irLen = Math.floor(ctx.sampleRate * 2.8);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    const pre = Math.floor(ctx.sampleRate * 0.07);
    for (let c = 0; c < 2; c++) {
      const ch = ir.getChannelData(c);
      let lp = 0;
      for (let i = pre; i < irLen; i++) {
        const t = (i - pre) / (irLen - pre);
        const k = 0.35 + 0.6 * t; // mais filtrado no fim da cauda
        lp += (Math.random() * 2 - 1 - lp) * (1 - k);
        ch[i] = lp * Math.pow(1 - t, 2.2);
      }
    }
    const convolver = ctx.createConvolver();
    convolver.buffer = ir;
    this.reverb = ctx.createGain();
    this.reverb.gain.value = 0.9;
    this.reverb.connect(convolver).connect(this.master);

    // Saturação suave (tanh): dá "corpo" e aspereza ao rugido sem soar como nota.
    this.shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.4) / Math.tanh(2.4);
    }
    this.shaper.curve = curve;
    this.shaper.oversample = '2x';
    this.shaper.connect(this.sfx);

    this.buildEngine();
    this.music.attach(ctx, this.master, this.reverb, this.noise);
  }

  private brownSource(): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.brown;
    return src;
  }

  private noiseSource(loop = false): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.loop = loop;
    if (!loop) src.loopStart = 0;
    return src;
  }

  private buildEngine(): void {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.master);

    const roar = this.noiseSource(true);
    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'lowpass';
    roarFilter.frequency.value = 500;
    roarFilter.Q.value = 0.7;
    const roarGain = ctx.createGain();
    roarGain.gain.value = 0.55;
    roar.connect(roarFilter).connect(roarGain).connect(gain);
    roar.start();

    const whineGain = ctx.createGain();
    whineGain.gain.value = 0.035;
    const whineFilter = ctx.createBiquadFilter();
    whineFilter.type = 'bandpass';
    whineFilter.frequency.value = 1800;
    whineFilter.Q.value = 2;
    whineGain.connect(whineFilter).connect(gain);
    const whine = [0, 7].map((detune) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = 900;
      o.detune.value = detune;
      o.connect(whineGain);
      o.start();
      return o;
    });
    this.engine = { gain, roarFilter, whine, whineGain };
  }

  /**
   * Chamar a cada quadro.
   * @param active motor ligado (jogando)
   * @param throttle 0–1
   * @param fuel 0–1 (alarme abaixo dos limites)
   */
  update(dt: number, active: boolean, throttle: number, fuel: number, low: number, critical: number, refueling: boolean): void {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const e = this.engine;
    e.gain.gain.setTargetAtTime(active ? 0.32 + throttle * 0.18 : 0, t, active ? 0.15 : 0.4);
    e.roarFilter.frequency.setTargetAtTime(380 + throttle * 900, t, 0.2);
    for (const o of e.whine) o.frequency.setTargetAtTime(760 + throttle * 520, t, 0.25);
    e.whineGain.gain.setTargetAtTime(0.025 + throttle * 0.03, t, 0.2);

    if (!active) return;
    // Alarme de combustível: bipes cada vez mais rápidos.
    if (fuel < low) {
      this.alarmTimer -= dt;
      if (this.alarmTimer <= 0) {
        this.alarmTimer = fuel < critical ? 0.35 : 0.9;
        this.beep(fuel < critical ? 980 : 760, 0.11, 0.16, 'square');
      }
    } else {
      this.alarmTimer = 0;
    }
    // Abastecendo: tique ascendente.
    if (refueling && fuel < 0.999) {
      this.refuelTimer -= dt;
      if (this.refuelTimer <= 0) {
        this.refuelTimer = 0.12;
        this.beep(500 + fuel * 700, 0.05, 0.08, 'triangle');
      }
    }
  }

  private beep(freq: number, dur: number, vol: number, type: OscillatorType, when = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.setValueAtTime(vol, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Atenuação pela distância (m) até o jato. */
  private falloff(distance: number): number {
    return 1 / (1 + Math.max(0, distance) / 60);
  }

  /** Rajada do canhão duplo. */
  cannon(): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = this.noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.value = 1400 + Math.random() * 400;
    hp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    src.connect(hp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 1.5, 0.09);
    // Baque grave.
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.06);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.22, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    o.connect(og).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.08);
  }

  /**
   * Explosão; `size` em metros (4 = lancha, 7 = depósito/bomba, 9 = ponte/jato), `distance` até o jato.
   * Só ruído, sem notas (uma nota grave é o que soa como "batida em latão"):
   * estalo agudo curto + rugido grave saturado com filtro fechando + sub-grave de ruído
   * + estalidos de destroços + eco de cânion (mais eco e menos estalo quanto mais longe).
   */
  explosion(size: number, distance: number): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const near = this.falloff(distance);
    const vol = Math.min(1, 0.3 + size * 0.08) * near;
    const dur = 1.1 + size * 0.22;
    // Longe, os agudos se perdem no ar: o estalo some e o filtro do corpo começa mais fechado.
    const bright = Math.max(0.15, near);

    // 1. Estalo (onda de choque): 60–90 ms de ruído agudo.
    {
      const src = this.noiseSource();
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 900;
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol * 0.9 * bright, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06 + size * 0.004);
      src.connect(hp).connect(g).connect(this.sfx);
      src.start(t, Math.random() * 1.5, 0.12);
    }

    // 2. Rugido: ruído marrom, filtro que fecha devagar, saturação; ataque rápido e cauda longa.
    const body = ctx.createGain();
    {
      const src = this.brownSource();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.4;
      lp.frequency.setValueAtTime(400 + 1400 * bright + size * 60, t);
      lp.frequency.exponentialRampToValueAtTime(260, t + dur * 0.35);
      lp.frequency.exponentialRampToValueAtTime(90, t + dur);
      body.gain.setValueAtTime(0.0001, t);
      body.gain.exponentialRampToValueAtTime(vol * 1.3, t + 0.012);
      body.gain.exponentialRampToValueAtTime(vol * 0.45, t + dur * 0.25);
      body.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(lp).connect(body).connect(this.shaper);
      src.start(t, Math.random() * 0.5, dur + 0.05);
    }

    // 3. Sub-grave: ruído abaixo de ~90 Hz (peso sem altura definida).
    {
      const src = this.brownSource();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 70 + size * 3;
      lp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol * 2.2, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.7);
      src.connect(lp).connect(g).connect(this.sfx);
      src.start(t, 0.5 + Math.random() * 0.5, dur);
    }

    // 4. Destroços: estalidos curtos e aleatórios logo depois do estouro.
    const grains = Math.round(size * 2.5);
    for (let i = 0; i < grains; i++) {
      const at = t + 0.08 + Math.pow(Math.random(), 1.6) * dur * 0.6;
      const src = this.noiseSource();
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1500 + Math.random() * 3500;
      bp.Q.value = 1.5;
      const g = ctx.createGain();
      const gv = vol * (0.12 + Math.random() * 0.18) * bright * (1 - (at - t) / dur);
      g.gain.setValueAtTime(Math.max(gv, 0.0002), at);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.012 + Math.random() * 0.025);
      src.connect(bp).connect(g).connect(this.sfx);
      src.start(at, Math.random() * 1.8, 0.05);
    }

    // Eco de cânion: envia o rugido para a reverberação, mais forte quanto mais longe.
    const send = ctx.createGain();
    send.gain.value = 0.35 + 0.5 * (1 - near);
    body.connect(send).connect(this.reverb);
  }

  splash(size: number, distance: number): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const vol = Math.min(0.5, 0.1 + size * 0.06) * this.falloff(distance);
    const src = this.noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'highpass';
    bp.frequency.value = 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35 + size * 0.05);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 1.2, 0.6);
  }

  /** Assobio da bomba caindo, durante o tempo de queda. */
  bombFall(duration: number): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(1500, t);
    o.frequency.exponentialRampToValueAtTime(420, t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.09, t + 0.1);
    g.gain.setValueAtTime(0.09, t + duration - 0.05);
    g.gain.linearRampToValueAtTime(0, t + duration);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + duration + 0.02);
  }

  /** Tiro inimigo (estalo agudo e curto). */
  enemyShot(distance: number): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const vol = 0.28 * this.falloff(distance);
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(900, t);
    o.frequency.exponentialRampToValueAtTime(220, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    o.connect(lp).connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.15);
  }

  /** Projétil passando perto (aviso de que quase acertou). */
  whiz(): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = this.noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(3200, t);
    bp.frequency.exponentialRampToValueAtTime(900, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random(), 0.3);
  }

  /** Aviso de jato inimigo: dois bipes graves e o rugido de um motor se aproximando. */
  incoming(distance: number): void {
    if (!this.ready) return;
    this.beep(520, 0.1, 0.14, 'square');
    this.beep(390, 0.16, 0.14, 'square', 0.13);
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = this.noiseSource(true);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(500, t);
    bp.frequency.exponentialRampToValueAtTime(1800, t + 2.2);
    const g = ctx.createGain();
    const vol = 0.3 * Math.max(0.4, this.falloff(distance / 3));
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 2.0);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.8);
    src.connect(bp).connect(g).connect(this.sfx);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 2.9);
  }

  /** Coleta (caixa, vida extra): arpejo curto. */
  pickup(): void {
    if (!this.ready) return;
    [660, 880, 1320].forEach((f, i) => this.beep(f, 0.08, 0.14, 'triangle', i * 0.06));
  }

  /** Ponte destruída / checkpoint: acorde ascendente. */
  checkpoint(): void {
    if (!this.ready) return;
    [523, 659, 784, 1046].forEach((f, i) => this.beep(f, 0.14, 0.12, 'triangle', 0.25 + i * 0.09));
  }

  /** Ação negada (sem bombas). */
  denied(): void {
    if (!this.ready) return;
    this.beep(180, 0.12, 0.15, 'square');
  }

  private get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running' && !this.muted;
  }
}
