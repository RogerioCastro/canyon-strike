/**
 * Teclado, gamepad, mouse (com o cursor capturado) e toque mapeados para as mesmas ações.
 *
 * Toque: arrastar na metade esquerda funciona como o mouse (lados = desviar, cima/baixo = alavanca de
 * aceleração); botões FOGO e BOMBA à direita. O arrasto é convertido em "pixels de mouse equivalentes"
 * para reaproveitar a mesma lógica de direção do jogo, com escala pelo tamanho da tela.
 */
export class Input {
  private keys = new Set<string>();
  private pressedOnce = new Set<string>();
  private padButtonsPrev: boolean[] = [];
  private mouseButtons = new Set<number>();
  private mouseDX = 0;
  private mouseDY = 0;
  /** true enquanto o cursor está capturado pelo jogo (Pointer Lock). */
  locked = false;
  onLockChange: (locked: boolean) => void = () => {};
  /** Ligado no primeiro toque na tela: mostra os controles de toque. */
  touchMode = false;
  /** Momento do último toque (para ignorar os eventos de mouse que o navegador simula depois dele). */
  lastTouch = 0;
  private touchFire = false;
  private touchBomb = false;
  private touchPause = false;
  private steerPointer: number | null = null;
  private steerLast = { x: 0, y: 0 };
  /** Mesmos valores de sensibilidade do mouse, usados para converter o arrasto (m/px e alavanca/px). */
  mouseScale = { steer: 0.06, throttle: 0.004 };
  /** Multiplicadores de sensibilidade do toque (opções do jogador). */
  touchSensitivity = { steer: 1, throttle: 1 };

  constructor(private readonly canvas: HTMLCanvasElement) {
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      this.mouseButtons.add(e.button);
      e.preventDefault();
    });
    document.addEventListener('mouseup', (e) => this.mouseButtons.delete(e.button));
    // Botão direito é a bomba: sem menu de contexto sobre o jogo.
    document.addEventListener('contextmenu', (e) => {
      if (this.locked || e.target === this.canvas || (e.target as HTMLElement).closest?.('.screen')) e.preventDefault();
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.mouseButtons.clear();
      this.mouseDX = this.mouseDY = 0;
      this.onLockChange(this.locked);
    });

    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      if (!e.repeat) this.pressedOnce.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    this.setupTouch();
  }

  /** Controles ativos por ponteiro (mouse capturado ou toque): o jogo usa os deltas de takeMouseDelta. */
  get pointerControl(): boolean {
    return this.locked || this.touchMode;
  }

  enableTouch(): void {
    if (this.touchMode) return;
    this.touchMode = true;
    document.body.classList.add('touch');
  }

  /** Mostra ou esconde os botões de toque (só durante o jogo). */
  showTouchUi(visible: boolean): void {
    document.getElementById('touch-ui')?.classList.toggle('hidden', !(visible && this.touchMode));
    if (!visible) {
      this.touchFire = this.touchBomb = false;
      this.steerPointer = null;
      document.querySelectorAll('#touch-ui .on').forEach((el) => el.classList.remove('on'));
    }
  }

  private setupTouch(): void {
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType !== 'touch') return;
        this.lastTouch = performance.now();
        this.enableTouch();
      },
      true,
    );
    const steer = document.getElementById('touch-steer');
    const knob = document.getElementById('touch-knob');
    const fire = document.getElementById('touch-fire');
    const bomb = document.getElementById('touch-bomb');
    const pause = document.getElementById('touch-pause');
    if (!steer || !knob || !fire || !bomb || !pause) return;

    // Arrasto relativo: a área toda da esquerda (≈ 55% da largura) cobre ~40 m de deslocamento lateral;
    // 40% da altura cobre o curso inteiro da alavanca.
    steer.addEventListener('pointerdown', (e) => {
      if (this.steerPointer !== null) return;
      this.steerPointer = e.pointerId;
      this.steerLast = { x: e.clientX, y: e.clientY };
      steer.setPointerCapture(e.pointerId);
      steer.classList.add('used');
      knob.classList.add('on');
      knob.style.left = `${e.clientX}px`;
      knob.style.top = `${e.clientY - steer.getBoundingClientRect().top}px`;
    });
    steer.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.steerPointer) return;
      const dx = e.clientX - this.steerLast.x;
      const dy = e.clientY - this.steerLast.y;
      this.steerLast = { x: e.clientX, y: e.clientY };
      const metersPerPx = 40 / Math.max(200, steer.clientWidth);
      const leverPerPx = 2 / Math.max(200, window.innerHeight * 0.4);
      this.mouseDX += (dx * metersPerPx * this.touchSensitivity.steer) / this.mouseScale.steer;
      this.mouseDY += (dy * leverPerPx * this.touchSensitivity.throttle) / this.mouseScale.throttle;
      knob.style.left = `${e.clientX}px`;
      knob.style.top = `${e.clientY - steer.getBoundingClientRect().top}px`;
    });
    const endSteer = (e: PointerEvent) => {
      if (e.pointerId !== this.steerPointer) return;
      this.steerPointer = null;
      knob.classList.remove('on');
    };
    steer.addEventListener('pointerup', endSteer);
    steer.addEventListener('pointercancel', endSteer);

    const hold = (el: HTMLElement, set: (on: boolean) => void) => {
      el.addEventListener('pointerdown', (e) => {
        el.setPointerCapture(e.pointerId);
        el.classList.add('on');
        set(true);
        e.preventDefault();
      });
      const off = () => {
        el.classList.remove('on');
        set(false);
      };
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    hold(fire, (on) => (this.touchFire = on));
    hold(bomb, (on) => (this.touchBomb = on));
    pause.addEventListener('pointerdown', (e) => {
      this.touchPause = true;
      e.preventDefault();
      e.stopPropagation();
    });
  }

  private gamepad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }

  private padPressedOnce(index: number): boolean {
    const pad = this.gamepad();
    const now = !!pad?.buttons[index]?.pressed;
    const before = this.padButtonsPrev[index] ?? false;
    return now && !before;
  }

  /** -1 (esquerda) a 1 (direita). */
  get steer(): number {
    let v = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) v -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) v += 1;
    const pad = this.gamepad();
    if (pad) {
      const ax = pad.axes[0] ?? 0;
      if (Math.abs(ax) > 0.15) v += ax;
      if (pad.buttons[14]?.pressed) v -= 1;
      if (pad.buttons[15]?.pressed) v += 1;
    }
    return Math.max(-1, Math.min(1, v));
  }

  /** -1 (frear) a 1 (acelerar). */
  get throttle(): number {
    let v = 0;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) v += 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) v -= 1;
    const pad = this.gamepad();
    if (pad) {
      const ay = pad.axes[1] ?? 0;
      if (Math.abs(ay) > 0.25) v -= ay;
      if (pad.buttons[12]?.pressed) v += 1;
      if (pad.buttons[13]?.pressed) v -= 1;
    }
    return Math.max(-1, Math.min(1, v));
  }

  /** Captura o cursor. Só funciona em resposta a um clique ou tecla do usuário. */
  requestLock(): void {
    if (this.locked || !this.canvas.requestPointerLock) return;
    // unadjustedMovement desliga a aceleração do sistema (movimento mais previsível); nem todo navegador aceita.
    const attempt = this.canvas.requestPointerLock({ unadjustedMovement: true }) as Promise<void> | undefined;
    attempt?.catch?.(() => this.canvas.requestPointerLock());
  }

  releaseLock(): void {
    if (this.locked) document.exitPointerLock();
  }

  /** Movimento do mouse acumulado desde a última chamada, em pixels. */
  takeMouseDelta(): { dx: number; dy: number } {
    const delta = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = this.mouseDY = 0;
    return delta;
  }

  get fireHeld(): boolean {
    if (this.keys.has('Space') || this.keys.has('KeyJ') || this.mouseButtons.has(0) || this.touchFire) return true;
    const pad = this.gamepad();
    return !!(pad?.buttons[0]?.pressed || pad?.buttons[7]?.pressed);
  }

  /** Segurar = mirar; soltar = lançar. */
  get bombHeld(): boolean {
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyK') || this.mouseButtons.has(2) || this.touchBomb) return true;
    const pad = this.gamepad();
    return !!(pad?.buttons[1]?.pressed || pad?.buttons[6]?.pressed);
  }

  consume(...codes: string[]): boolean {
    for (const c of codes) {
      if (this.pressedOnce.has(c)) {
        this.pressedOnce.delete(c);
        return true;
      }
    }
    return false;
  }

  get startPressed(): boolean {
    return this.consume('Enter', 'NumpadEnter') || this.padPressedOnce(9) || this.padPressedOnce(0);
  }

  get pausePressed(): boolean {
    const touch = this.touchPause;
    this.touchPause = false;
    return this.consume('Escape', 'KeyP') || this.padPressedOnce(9) || touch;
  }

  /** Chamar ao fim de cada quadro. */
  endFrame(): void {
    this.pressedOnce.clear();
    const pad = this.gamepad();
    this.padButtonsPrev = pad ? pad.buttons.map((b) => b.pressed) : [];
  }
}
