import * as THREE from 'three';
import type GUI from 'lil-gui';
import { CONFIG, type CameraSettings } from './config';
import { Sound } from './audio';
import { OptionsScreen } from './options';
import { newSectorStats, recordSector, sectorRecord, type SectorStats } from './sectorstats';
import type { SectorReport } from './hud';
import { loadSettings, saveSettings, type Settings } from './settings';
import { Effects } from './effects';
import { EnemyFire, type FireEvents } from './enemyfire';
import { Entities, type Entity } from './entities';
import { Hud } from './hud';
import { Input } from './input';
import { Jet } from './jet';
import { PostFX, QUALITY, type Quality } from './post';
import { makeEnvironment, makeWaterMaterial, shallowColor, waterTime } from './water';
import { atmosphereAt, biomeOfSector, makeAtmosphere } from './biomes';
import { BRIDGE_DECK_Y } from './models';
import { clamp } from './noise';
import { RiverModel } from './river';
import { BombBay, Cannon } from './weapons';
import { World } from './world';
// Fonte local (Barlow Condensed, licença OFL): só o subconjunto latino dos 3 pesos usados.
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './style.css';
import { formatScore, loadLeaderboard, renderLeaderboard, submitScore } from './leaderboard';

type State = 'menu' | 'playing' | 'paused' | 'dying' | 'gameover';

const STEP = 1 / 60;
/** Posição do sol em relação ao ponto que a câmera mira: baixo, à esquerda e um pouco à frente. */
const SUN_OFFSET = new THREE.Vector3(-95, 60, -40);
const HI_SCORE_KEY = 'canyon-strike.hiScore';
/** Tipos que contam como inimigos abatidos no resultado do setor. */
const ENEMY_KINDS = new Set(['boat', 'heli', 'truck', 'aa', 'jet']);

const DEATH_MESSAGES: Record<string, string> = {
  bank: 'COLISÃO COM A MARGEM',
  boat: 'COLISÃO COM LANCHA',
  heli: 'COLISÃO COM HELICÓPTERO',
  bridge: 'COLISÃO COM A PONTE',
  truck: 'COLISÃO COM A PONTE',
  fuel: 'SEM COMBUSTÍVEL',
  shot: 'ATINGIDO POR FOGO INIMIGO',
  jet: 'COLISÃO COM JATO INIMIGO',
};

class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private atmosphere = makeAtmosphere();
  private water: THREE.Mesh;
  private fog: THREE.Fog;
  private model: RiverModel;
  private world: World;
  private entities: Entities;
  private effects = new Effects();
  private cannon = new Cannon();
  private bombBay = new BombBay();
  private enemyFire = new EnemyFire(CONFIG.seed);
  private fireEvents: FireEvents = {
    onShot: (x, y, d) => {
      this.effects.muzzle(x, y, -d);
      this.sound.enemyShot(this.distanceTo(x, d));
    },
    onNearMiss: () => this.sound.whiz(),
    onWall: (x, y, d) => this.effects.dustAt(x, y, -d),
  };
  private jet = new Jet();
  private input: Input;
  private hud = new Hud();
  private sound = new Sound();
  /** Preferências do jogador (menu de opções), salvas no navegador. */
  private settings: Settings = loadSettings();
  private options: OptionsScreen;

  private cam: CameraSettings = { ...CONFIG.camera };
  private mouse: { steerSensitivity: number; throttleSensitivity: number; invertY: boolean; maxLead: number } = { ...CONFIG.mouse };
  private debug = { invincible: false, infiniteFuel: false, infiniteBombs: false, seed: CONFIG.seed as number };
  private quality = { preset: 'alto' as Quality, bloom: true, shadows: true, ao: false, auto: true };
  /** Amostras de duração de quadro para o ajuste automático de qualidade. */
  private frameSamples = 0;
  private frameTimeSum = 0;
  private post: PostFX;
  private flash = 0;

  private state: State = 'menu';
  private stateBeforePause: State = 'playing';
  private time = 0;
  private accumulator = 0;
  private lastFrame = performance.now();

  // Estado do jogador (x lateral, d distância percorrida).
  private x = 0;
  private d = 0;
  private prevX = 0;
  private prevD = 0;
  private vx = 0;
  private speed: number = CONFIG.player.speedCruise;
  private fuel = 1;
  private lives: number = CONFIG.lives;
  private bombs: number = CONFIG.bomb.start;
  private bombCooldown = 0;
  private bombHeldPrev = false;
  private score = 0;
  private nextLifeAt: number = CONFIG.extraLifeEvery;
  private hiScore = Number(localStorage.getItem(HI_SCORE_KEY) ?? 0) || 0;
  private updateReady = false;
  /** Quadros desenhados (a tela de carregamento some depois dos primeiros, já com shaders prontos). */
  private framesDrawn = 0;
  /** Número de pontes destruídas; o STAGE exibido é isto + 1. */
  private bridgesDestroyed = 0;
  private checkpointD = 0;
  /** Estatísticas do setor em andamento (tela de resultado ao cruzar a ponte). */
  private sectorStats: SectorStats = newSectorStats(1, 0, 0);
  /** Segundos restantes do quadro de resultado na tela (0 = escondido). */
  private sectorReportTimer = 0;
  /** Último setor concluído (mostrado também na pausa). */
  private lastReport: SectorReport | null = null;
  /** O que o quadro está mostrando agora, para só redesenhar quando muda. */
  private reportShown = '';
  private warnedBridge = -1;
  private warnedArmored: Entity | null = null;
  private deathTimer = 0;
  private deathCause = '';
  private refueling = false;
  private shake = 0;
  private camX = 0;
  /** Posição lateral para onde o mouse está levando o jato. */
  private mouseTargetX = 0;
  /** Alavanca de aceleração do mouse: −1 (mínimo) a +1 (máximo); fica onde foi deixada. */
  private throttleLever = 0;
  /** Evita que o mesmo Esc que soltou o cursor também tire o jogo da pausa. */
  private pauseLockoutUntil = 0;

  // Leituras para o painel de depuração.
  private fps = 60;
  private visibleRange = 0;
  private readout = document.getElementById('debug-readout')!;
  /** Painel de ajuste (desenvolvimento): carregado só quando aberto pela primeira vez. */
  private gui: GUI | null = null;
  private guiLoading = false;
  private raycaster = new THREE.Raycaster();
  private waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private tmpV = new THREE.Vector3();
  private markerV = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.input = new Input(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    const sky = new THREE.Color('#b9c8cc');
    this.scene.background = sky;
    this.fog = new THREE.Fog(sky, this.cam.fogNear, this.cam.fogFar);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(this.cam.fov, 16 / 9, 1, 1200);

    // Luz de fim de tarde: sol quente e baixo vindo da esquerda, céu frio preenchendo as sombras.
    this.hemi = new THREE.HemisphereLight('#d6e6ef', '#5e5640', 1.05);
    this.scene.add(this.hemi);
    this.scene.environment = makeEnvironment(this.renderer, SUN_OFFSET.clone().normalize());
    this.scene.environmentIntensity = 0.9;
    this.sun = new THREE.DirectionalLight('#ffd9a0', 2.9);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -130;
    sc.right = 130;
    sc.top = 180;
    sc.bottom = -100;
    sc.near = 1;
    sc.far = 450;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun, this.sun.target);

    this.water = new THREE.Mesh(
      new THREE.PlaneGeometry(900, 1100),
      makeWaterMaterial(),
    );
    this.water.rotation.x = -Math.PI / 2;
    this.water.receiveShadow = true;
    this.scene.add(this.water);

    this.model = new RiverModel(this.debug.seed);
    this.world = new World(this.model);
    this.entities = new Entities(this.model);
    this.world.onChunkCreated = (i, d0, d1) => this.entities.spawnChunk(i, d0, d1);
    this.entities.onJetIncoming = (e) => {
      if (this.state !== 'playing') return;
      this.hud.flash('JATO INIMIGO À FRENTE', 1.6);
      this.sound.incoming(this.distanceTo(e.x, e.d));
      this.sound.music.boost(8);
    };
    this.scene.add(this.world.root, this.entities.root, this.effects.root, this.cannon.mesh, this.bombBay.root, this.enemyFire.root);

    this.jet.root.position.y = CONFIG.player.altitude;
    this.scene.add(this.jet.root);

    this.post = new PostFX(this.renderer, this.scene, this.camera);
    // Em desenvolvimento o painel abre já no início; na versão publicada, só com a tecla G
    // (e só então o código dele é baixado).
    if (import.meta.env.DEV) void this.loadGui();
    this.refreshMenuBest();
    // O recorde do HUD nunca fica abaixo do 1º lugar do placar.
    this.hiScore = Math.max(this.hiScore, loadLeaderboard()[0]?.score ?? 0);

    // Menu de opções: aberto pelo botão OPÇÕES (menu e pausa) ou pela tecla O.
    this.options = new OptionsScreen(this.settings);
    this.options.onChange = () => this.applySettings();
    this.options.onClose = (returnTo) => {
      this.showScreen(returnTo);
      this.refreshSectorReport();
    };
    for (const b of document.querySelectorAll<HTMLElement>('[data-open-options]')) {
      b.addEventListener('click', () => {
        b.blur(); // senão Enter/Espaço depois reabririam pelo botão
        this.openOptions();
      });
    }
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => {
      this.sound.unlock();
      if (e.code === 'KeyG') this.toggleDebug();
      if (e.code === 'KeyM') this.toggleMute();
      if (e.code === 'KeyO' && (this.state === 'menu' || this.state === 'paused' || this.state === 'gameover') && !this.options.isOpen) this.openOptions();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.setPaused(true);
    });

    // Mouse: um clique começa/continua o jogo e captura o cursor.
    // Toque: um toque começa/continua o jogo (sem captura de cursor); tenta tela cheia e paisagem.
    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.sound.unlock();
      if ((e.target as HTMLElement).closest('.lil-gui, #touch-ui, .menu-btn') || this.options.isOpen) return;
      if (this.state === 'menu' || this.state === 'gameover') {
        this.enterFullscreen();
        this.startRun();
      } else if (this.state === 'paused') {
        this.setPaused(false);
      }
    });
    document.addEventListener('mousedown', (e) => {
      // Ignora o clique de mouse que o navegador simula logo depois de um toque.
      if (performance.now() - this.input.lastTouch < 800) return;
      this.sound.unlock();
      if ((e.target as HTMLElement).closest('.lil-gui, .menu-btn') || this.options.isOpen) return;
      if (e.button !== 0 && e.button !== 2) return;
      if (this.state === 'menu' || this.state === 'gameover') this.startRun();
      else if (this.state === 'paused') this.setPaused(false);
      else if (this.input.locked) return;
      this.input.requestLock();
    });
    this.input.onLockChange = (locked) => {
      if (locked) {
        this.mouseTargetX = this.x;
      } else if (this.state === 'playing' || this.state === 'dying') {
        // Esc solta o cursor (regra do navegador): pausa para o jogador não perder o controle.
        this.setPaused(true);
        this.pauseLockoutUntil = performance.now() + 400;
      }
    };

    this.applySettings();
    this.resize();
    this.resetRun();
    requestAnimationFrame((t) => this.frame(t));
  }

  // ---------- Ciclo principal ----------

  /** Mostra o aviso de nova versão (fora das partidas em andamento). */
  notifyUpdate(): void {
    this.updateReady = true;
    const btn = document.getElementById('update-btn')!;
    btn.onclick = () => location.reload();
    this.refreshUpdateBanner();
  }

  private refreshUpdateBanner(): void {
    const show = this.updateReady && this.state !== 'playing' && this.state !== 'dying' && !this.options.isOpen;
    const el = document.getElementById('update-banner')!;
    if (el.classList.contains('hidden') === show) el.classList.toggle('hidden', !show);
  }

  private hideLoading(): void {
    const el = document.getElementById('loading');
    if (!el) return;
    el.classList.add('done');
    setTimeout(() => el.remove(), 450);
  }

  private frame(now: number): void {
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    this.autoQuality(dt);

    this.handleStateInput();
    this.updateMusic();

    this.accumulator += dt;
    while (this.accumulator >= STEP) {
      this.prevX = this.x;
      this.prevD = this.d;
      this.fixedUpdate(STEP);
      this.accumulator -= STEP;
    }
    const alpha = this.accumulator / STEP;
    const rx = this.prevX + (this.x - this.prevX) * alpha;
    const rd = this.prevD + (this.d - this.prevD) * alpha;

    this.world.update(rd);
    this.updateVisuals(rx, rd, dt);
    const p = CONFIG.player;
    this.sound.update(
      dt,
      this.state === 'playing',
      (this.speed - p.speedMin) / (p.speedMax - p.speedMin),
      this.fuel,
      CONFIG.fuel.lowThreshold,
      CONFIG.fuel.criticalThreshold,
      this.refueling,
    );
    this.post.flash = this.flash;
    this.post.render();
    if (++this.framesDrawn === 3) this.hideLoading();
    if (this.updateReady) this.refreshUpdateBanner();
    this.updateReadout();
    this.input.endFrame();
    requestAnimationFrame((t) => this.frame(t));
  }

  private handleStateInput(): void {
    if (this.options.isOpen) {
      // Com as opções abertas, Esc (ou O) volta; nada começa nem continua a partida por trás.
      if (this.input.consume('Escape', 'KeyO')) this.options.close();
      this.input.consume('Enter', 'NumpadEnter', 'KeyP');
      return;
    }
    switch (this.state) {
      case 'menu':
      case 'gameover':
        if (this.input.startPressed) this.startRun();
        break;
      case 'playing':
        if (this.input.pausePressed) this.setPaused(true);
        break;
      case 'paused':
        if (performance.now() < this.pauseLockoutUntil) {
          this.input.consume('Escape', 'KeyP');
          break;
        }
        if (this.input.pausePressed || this.input.startPressed) this.setPaused(false);
        break;
    }
  }

  private fixedUpdate(dt: number): void {
    if (this.state === 'paused') return;
    if (this.state !== 'playing') this.input.takeMouseDelta();
    this.time += dt;
    if (this.state === 'playing') this.updatePlaying(dt);
    else if (this.state === 'dying') this.updateDying(dt);
    else if (this.state === 'menu') {
      // Demonstração no menu: o jato segue o centro do rio antes da primeira ponte.
      this.d += CONFIG.player.speedCruise * 0.6 * dt;
      this.x += (this.model.center(this.d + 10) - this.x) * Math.min(1, dt * 3);
      if (this.d > CONFIG.world.sectorLength - 250) this.respawnAt(0);
    }
    if (this.state !== 'playing') this.bombBay.hideReticle();
    if (this.state !== 'gameover') this.entities.update(dt, this.d, this.time, this.x);
    if (this.state !== 'playing') this.updateEnemyFire(dt, false);
    this.effects.update(dt);
    this.shake = Math.max(0, this.shake - dt * 2.5);
    this.flash = Math.max(0, this.flash - dt * 2.2);
    waterTime.value = this.time;
  }

  private updatePlaying(dt: number): void {
    const p = CONFIG.player;

    // Movimento: teclado/gamepad têm prioridade; sem eles, vale o mouse.
    let throttle = this.input.throttle;
    let steer = this.input.steer;
    const { dx, dy } = this.input.takeMouseDelta();
    if (this.input.pointerControl) {
      const m = this.mouse;
      this.throttleLever = clamp(this.throttleLever + (m.invertY ? dy : -dy) * m.throttleSensitivity, -1, 1);
      if (throttle === 0) throttle = this.throttleLever;
      if (steer !== 0) {
        this.mouseTargetX = this.x;
      } else {
        this.mouseTargetX = clamp(this.mouseTargetX + dx * m.steerSensitivity, this.x - m.maxLead, this.x + m.maxLead);
        // Vai até o alvo e desacelera perto dele.
        steer = clamp((this.mouseTargetX - this.x) / 3, -1, 1);
      }
    }
    const targetSpeed =
      throttle >= 0 ? p.speedCruise + throttle * (p.speedMax - p.speedCruise) : p.speedCruise + throttle * (p.speedCruise - p.speedMin);
    this.speed += clamp(targetSpeed - this.speed, -p.speedAccel * dt, p.speedAccel * dt);
    const targetVx = steer * p.lateralSpeed;
    this.vx += clamp(targetVx - this.vx, -p.lateralAccel * dt, p.lateralAccel * dt);
    this.x += this.vx * dt;
    this.d += this.speed * dt;

    // Setor concluído: passou pela ponte destruída que o fecha.
    const k = this.sectorStats.index;
    if (this.bridgesDestroyed >= k && this.d > k * CONFIG.world.sectorLength + CONFIG.player.halfLength) this.completeSector();
    if (this.sectorReportTimer > 0) {
      this.sectorReportTimer -= dt;
      if (this.sectorReportTimer <= 0) this.refreshSectorReport();
    }

    // Combustível: gasta mais quanto mais rápido; depósito intacto reabastece.
    if (!this.debug.infiniteFuel) {
      this.fuel -= CONFIG.fuel.drainPerSecond * (0.55 + 0.45 * (this.speed / p.speedCruise)) * dt;
    }
    this.refueling = !!this.entities.overlapping(this.x, this.d, p.halfWidth * 0.5, p.halfLength, (e) => e.kind === 'depot');
    if (this.refueling) {
      const added = Math.min(CONFIG.fuel.refillPerSecond * dt, Math.max(0, 1 - this.fuel));
      this.fuel += added;
      this.sectorStats.fuelAdded += added;
    }
    this.fuel = clamp(this.fuel, 0, 1);

    // Caixa de suprimento.
    const crate = this.entities.overlapping(this.x, this.d, p.halfWidth, p.halfLength, (e) => e.kind === 'crate');
    if (crate) {
      this.entities.destroy(crate);
      this.effects.sparkAt(crate.x, 2, -crate.d);
      this.sound.pickup();
      if (this.bombs < CONFIG.bomb.max) {
        this.bombs++;
        this.hud.flash('+1 BOMBA', 1.2);
      } else {
        this.addScore(50);
        this.hud.flash('BOMBAS NO MÁXIMO +50', 1.2);
      }
    }

    this.updateWeapons(dt);
    this.warnReinforcedBridge();

    const shot = this.updateEnemyFire(dt, true);
    if (this.fuel <= 0) return this.die('fuel');
    if (this.debug.invincible) return;
    if (shot) return this.die('shot');
    if (this.hitsBank()) return this.die('bank');
    const hit = this.entities.overlapping(this.x, this.d, p.halfWidth * 0.85, p.halfLength * 0.85, (e) => e.solid);
    if (hit) {
      // Bater num inimigo também o destrói (sem pontos).
      if (hit.kind !== 'bridge' && hit.kind !== 'truck') this.kill(hit, 0);
      this.die(hit.kind);
    }
  }

  /** Tiros inimigos; `firing` = false só move os projéteis que já estão no ar. */
  private updateEnemyFire(dt: number, firing: boolean): boolean {
    return this.enemyFire.update(
      dt,
      this.entities.list,
      this.x,
      this.d,
      this.speed,
      this.model.difficulty(this.d),
      firing && this.d > this.entities.safeUntil - CONFIG.enemies.safeZone * 0.3,
      (d) => this.model.banks(d),
      this.fireEvents,
    );
  }

  private updateWeapons(dt: number): void {
    const alt = CONFIG.player.altitude;

    // Canhão.
    if (this.cannon.trigger(dt, this.input.fireHeld, this.x, this.d, this.speed)) {
      const gz = -(this.d + CONFIG.player.halfLength + 1);
      for (const side of [-1, 1]) this.effects.muzzle(this.x + side * CONFIG.cannon.spread, alt - 0.25, gz);
      this.sound.cannon();
    }
    this.cannon.update(
      dt,
      (bx, d0, d1) => {
        const [l, r] = this.model.banks(d1);
        if (bx < l || bx > r) {
          this.effects.dustAt(bx, alt, -d1);
          return true;
        }
        const target = this.entities.bulletHit(bx, d0, d1);
        if (target) {
          this.damage(target, 1, bx, Math.max(d0, target.d - target.halfD));
          return true;
        }
        return false;
      },
      (bx, bd) => {
        const [l, r] = this.model.banks(bd);
        if (bx > l && bx < r) this.effects.splashAt(bx, -bd, 0.9);
      },
    );

    // Bomba: segurar mira, soltar lança.
    this.bombCooldown -= dt;
    const held = this.input.bombHeld;
    const ready = (this.bombs > 0 || this.debug.infiniteBombs) && this.bombCooldown <= 0;
    if (held && ready) {
      const ld = this.d + BombBay.throwDistance(this.speed);
      this.bombBay.showReticle(this.x, ld, this.groundY(this.x, ld), this.time);
    } else {
      this.bombBay.hideReticle();
    }
    if (held && !this.bombHeldPrev && !ready && this.bombs <= 0 && !this.debug.infiniteBombs) {
      this.sound.denied();
      this.hud.flash('SEM BOMBAS', 0.8);
    }
    if (!held && this.bombHeldPrev && ready) {
      this.bombBay.drop(this.x, this.d, this.speed);
      this.sound.bombFall(CONFIG.bomb.fallTime);
      this.sectorStats.bombsUsed++;
      if (!this.debug.infiniteBombs) this.bombs--;
      this.bombCooldown = CONFIG.bomb.cooldown;
    }
    this.bombHeldPrev = held;
    this.bombBay.update(dt, (bx, bd) => this.detonate(bx, bd));
  }

  /** Altura do chão (ou da água) num ponto. */
  private groundY(x: number, d: number): number {
    const [l, r] = this.model.banks(d);
    return x > l && x < r ? 0 : Math.max(0, this.model.heightAtWorld(x, d));
  }

  private detonate(x: number, d: number): void {
    const { radius } = CONFIG.bomb;
    const y = this.groundY(x, d);
    if (y <= 0) {
      this.effects.splashAt(x, -d, 5.5);
      this.effects.explosion(x, 1, -d, 5);
    } else {
      this.effects.explosion(x, y + 1, -d, 7);
    }
    this.effects.shockwave(x, y, -d, radius);
    this.sound.explosion(8, this.distanceTo(x, d));
    if (y <= 0) this.sound.splash(6, this.distanceTo(x, d));
    this.shake = Math.max(this.shake, 0.55);
    this.flash = Math.max(this.flash, 0.18);

    const targets = this.entities.inBlast(x, d, radius);
    const kills = targets.length;
    const multiplier = kills >= 3 ? 3 : kills;
    for (const t of targets) if (t.alive) this.kill(t, Math.max(1, multiplier));
    if (multiplier > 1) this.hud.flash(`COMBO x${multiplier}`, 1.2);
  }

  private damage(e: Entity, amount: number, hx: number, hd: number): void {
    if (e.armored) {
      // Blindado: o canhão só ricocheteia. Dica uma vez por alvo.
      this.effects.sparkAt(hx, 2.5, -hd);
      if (this.warnedArmored !== e) {
        this.warnedArmored = e;
        this.hud.flash('BLINDADO · USE A BOMBA', 1.4);
      }
      return;
    }
    e.hp -= amount;
    this.effects.sparkAt(hx, e.kind === 'bridge' ? BRIDGE_DECK_Y + 1 : e.y + 1, -hd);
    if (e.hp <= 0) this.kill(e, 1);
  }

  /** Destrói a entidade, gera efeitos e soma pontos (multiplier 0 = sem pontos). */
  private kill(e: Entity, multiplier: number): void {
    const extra = this.entities.destroy(e);
    const z = -e.d;
    this.sound.explosion(e.kind === 'depot' ? 7 : e.kind === 'bridge' ? 9 : 4, this.distanceTo(e.x, e.d));
    switch (e.kind) {
      case 'boat':
        this.effects.explosion(e.x, 1.5, z, 4);
        this.effects.splashAt(e.x, z, 3);
        break;
      case 'heli':
        this.effects.explosion(e.x, e.y, z, 4.5);
        break;
      case 'depot':
        this.effects.explosion(e.x, 2, z, 7);
        this.effects.shockwave(e.x, 0, z, 10);
        this.shake = Math.max(this.shake, 0.4);
        break;
      case 'truck':
        this.effects.explosion(e.x, e.y + 1, z, 4);
        break;
      case 'aa':
        this.effects.explosion(e.x, 2, z, 6);
        this.effects.shockwave(e.x, 0.5, z, 7);
        break;
      case 'jet':
        this.effects.explosion(e.x, e.y, z, 5.5);
        this.effects.splashAt(e.x, z, 2.5);
        break;
      case 'bridge':
        this.onBridgeDestroyed(e);
        break;
    }
    let points = e.points;
    for (const t of extra) {
      this.effects.explosion(t.x, t.y + 1, -t.d, 4);
      points += t.points;
    }
    if (e.kind === 'depot') this.sectorStats.depotsDestroyed.add(Math.round(e.d));
    if (multiplier > 0) this.sectorStats.kills += (ENEMY_KINDS.has(e.kind) ? 1 : 0) + extra.filter((t) => ENEMY_KINDS.has(t.kind)).length;
    this.addScore(points * multiplier);
  }

  private onBridgeDestroyed(e: Entity): void {
    const k = e.bridgeIndex!;
    for (let i = 0; i < 6; i++) {
      const bx = e.x - e.halfX * 0.7 + (i / 5) * e.halfX * 1.4;
      this.effects.explosion(bx, BRIDGE_DECK_Y + 2, -e.d + (Math.random() - 0.5) * 4, 6);
      this.effects.splashAt(bx, -e.d, 3.5);
    }
    this.shake = Math.max(this.shake, 0.8);
    this.flash = Math.max(this.flash, 0.18);
    this.bridgesDestroyed = Math.max(this.bridgesDestroyed, k);
    this.entities.lastBridgeDestroyed = Math.max(this.entities.lastBridgeDestroyed, k);
    this.checkpointD = e.d + 25;
    this.sound.checkpoint();
    let msg = `PONTE ${String(k).padStart(2, '0')} DESTRUÍDA`;
    if (this.bombs < CONFIG.bomb.max) {
      this.bombs++;
      msg += ' · +1 BOMBA';
    }
    this.hud.flash(msg, 2);
  }

  /** Depósitos do setor: quantos existiam e quantos ficaram intactos. */
  private depotCount(st: SectorStats): { total: number; intact: number } {
    const sl = CONFIG.world.sectorLength;
    let total = 0;
    for (const d of this.entities.depotsSeen) if (d >= (st.index - 1) * sl && d < st.index * sl) total++;
    return { total, intact: total - st.depotsDestroyed.size };
  }

  /**
   * Música: tema do ambiente do setor atual, intensidade pelo setor (1 no primeiro,
   * 2 no segundo e terceiro, 3 dali em diante) e modo pelo estado do jogo.
   */
  private updateMusic(): void {
    const m = this.sound.music;
    const sector = Math.floor(this.d / CONFIG.world.sectorLength);
    m.setMode(
      this.state === 'paused' ? 'pause' : this.state === 'gameover' ? 'gameover' : this.state === 'menu' ? 'menu' : 'play',
    );
    if (this.state !== 'gameover') m.setTheme(biomeOfSector(this.state === 'menu' ? 0 : sector).label.split(' ')[0].toLowerCase());
    m.setIntensity(sector === 0 ? 1 : sector <= 2 ? 2 : 3);
  }

  /** Mostra o resultado do setor que acabou e começa a contar o próximo. */
  private completeSector(): void {
    const st = this.sectorStats;
    const points = Math.floor(this.score - st.startScore);
    const { previous, isRecord } = recordSector(st.index, points);
    this.lastReport = this.buildReport(st, false);
    this.lastReport.previousRecord = previous;
    this.lastReport.isRecord = isRecord;
    this.sectorReportTimer = CONFIG.sectorReportSeconds;
    this.sectorStats = newSectorStats(st.index + 1, this.score, this.time);
    this.reportShown = ''; // resultado novo: entra de novo, mesmo se já havia um na tela
    this.refreshSectorReport();
  }

  private buildReport(st: SectorStats, inProgress: boolean): SectorReport {
    return {
      index: st.index,
      inProgress,
      name: biomeOfSector(st.index - 1).label,
      points: Math.floor(this.score - st.startScore),
      kills: st.kills,
      depots: this.depotCount(st),
      bombsUsed: st.bombsUsed,
      fuelAdded: st.fuelAdded,
      seconds: this.time - st.startTime,
      deaths: st.deaths,
      previousRecord: sectorRecord(st.index),
      isRecord: false,
    };
  }

  /**
   * Decide o que o quadro de resultado mostra: na pausa, sempre (o último setor concluído
   * ou, antes da primeira ponte, o setor em andamento); em jogo, só nos segundos depois de
   * cruzar a ponte e se a opção estiver ligada; no menu, fim de jogo e opções, nada.
   */
  private refreshSectorReport(): void {
    let report: SectorReport | null = null;
    let key = '';
    if (this.state === 'paused' && !this.options.isOpen) {
      report = this.lastReport ?? this.buildReport(this.sectorStats, true);
      key = `${report.index}:${report.inProgress}`;
    } else if ((this.state === 'playing' || this.state === 'dying') && this.settings.showSectorReport && this.sectorReportTimer > 0 && this.lastReport) {
      report = this.lastReport;
      key = `${report.index}:false`;
    }
    // Na pausa o texto da tela de pausa se desloca para a direita, para não ficar sob o quadro.
    document.getElementById('screen-pause')!.classList.toggle('with-report', this.state === 'paused' && report !== null);
    if (key === this.reportShown) return;
    // Só anima a entrada quando o quadro não estava na tela.
    this.hud.sectorReport(report, this.reportShown === '');
    this.reportShown = key;
  }

  private warnReinforcedBridge(): void {
    const next = this.entities.nextBridge(this.d);
    if (next?.reinforced && next.d - this.d < 380 && this.warnedBridge !== next.bridgeIndex) {
      this.warnedBridge = next.bridgeIndex!;
      this.hud.flash('PONTE REFORÇADA · USE A BOMBA', 2.5);
    }
  }

  private addScore(points: number): void {
    if (points <= 0) return;
    this.score += points;
    if (this.score > this.hiScore) this.hiScore = this.score;
    while (this.score >= this.nextLifeAt) {
      this.nextLifeAt += CONFIG.extraLifeEvery;
      this.lives++;
      this.hud.flash('VIDA EXTRA', 1.6);
      this.sound.pickup();
    }
  }

  /** Distância (m) de um ponto (x, d) até o jato. */
  private distanceTo(x: number, d: number): number {
    return Math.hypot(x - this.x, d - this.d);
  }

  /** Colisão 2D no plano da água: testa a cauda, o meio e o nariz do jato contra as margens. */
  private hitsBank(): boolean {
    const p = CONFIG.player;
    for (const offset of [-p.halfLength, 0, p.halfLength]) {
      const [left, right] = this.model.banks(this.d + offset);
      if (this.x - p.halfWidth < left || this.x + p.halfWidth > right) return true;
    }
    return false;
  }

  private die(cause: string): void {
    this.state = 'dying';
    this.deathCause = cause;
    this.deathTimer = 0;
    this.lives -= 1;
    this.sectorStats.deaths++;
    this.shake = 1;
    this.flash = 0.4;
    this.jet.root.visible = false;
    this.bombBay.hideReticle();
    this.effects.explosion(this.x, CONFIG.player.altitude, -this.d, 7);
    this.effects.splashAt(this.x, -this.d, 4);
    this.sound.explosion(9, 0);
    this.sound.music.duck();
    this.hud.flash(DEATH_MESSAGES[cause] ?? 'ABATIDO', 1.4);
  }

  private updateDying(dt: number): void {
    this.deathTimer += dt;
    if (this.deathTimer >= CONFIG.deathDuration) {
      if (this.lives > 0) {
        this.respawnAt(this.checkpointD);
        this.state = 'playing';
      } else {
        this.gameOver();
      }
    }
  }

  // ---------- Estados ----------

  private resetRun(): void {
    this.lives = CONFIG.lives;
    this.bombs = CONFIG.bomb.start;
    this.score = 0;
    this.nextLifeAt = CONFIG.extraLifeEvery;
    this.bridgesDestroyed = 0;
    this.checkpointD = 0;
    this.sectorStats = newSectorStats(1, 0, this.time);
    this.entities.depotsSeen.clear();
    this.sectorReportTimer = 0;
    this.lastReport = null;
    this.warnedBridge = -1;
    this.entities.lastBridgeDestroyed = 0;
    this.respawnAt(0);
  }

  /**
   * Coloca o jato no centro do rio na distância d, com tanque cheio, e reconstrói o trecho:
   * inimigos à frente renascem nas mesmas posições, pontes já destruídas não.
   */
  private respawnAt(d: number): void {
    this.d = this.prevD = d;
    this.x = this.prevX = this.camX = this.model.center(d);
    this.vx = 0;
    this.speed = CONFIG.player.speedCruise;
    this.fuel = 1;
    this.bombCooldown = 0;
    this.bombHeldPrev = false;
    this.mouseTargetX = this.x;
    this.throttleLever = 0;
    this.jet.root.visible = true;
    this.cannon.clear();
    this.bombBay.clear();
    this.enemyFire.clear();
    this.effects.clear();
    this.entities.clear();
    this.entities.safeFrom = d;
    this.entities.safeUntil = d + CONFIG.enemies.safeZone;
    this.world.clear();
    this.world.update(d);
  }

  private startRun(): void {
    this.resetRun();
    this.state = 'playing';
    this.showScreen(null);
    this.hud.show(true);
    this.hud.flash('STAGE 01');
    this.refreshSectorReport();
  }

  private gameOver(): void {
    this.state = 'gameover';
    this.input.releaseLock();
    this.sectorReportTimer = 0;
    this.refreshSectorReport();
    this.hiScore = Math.max(this.hiScore, Math.floor(this.score));
    localStorage.setItem(HI_SCORE_KEY, String(Math.floor(this.hiScore)));
    const sector = this.sectorStats.index;
    const { board, rank } = submitScore({
      score: Math.floor(this.score),
      sector,
      bridges: this.bridgesDestroyed,
      distance: Math.max(0, this.d),
      date: new Date().toISOString(),
    });
    document.getElementById('gameover-score')!.textContent =
      `Pontos: ${formatScore(this.score)} · Setor ${String(sector).padStart(2, '0')} · Pontes: ${this.bridgesDestroyed}`;
    const rankEl = document.getElementById('gameover-rank')!;
    rankEl.textContent =
      rank === 0 ? 'NOVO RECORDE · 1º LUGAR' : rank > 0 ? `${rank + 1}º LUGAR NO PLACAR` : board.length ? 'Fora dos 10 melhores' : '';
    rankEl.classList.toggle('top', rank >= 0);
    renderLeaderboard(document.getElementById('leaderboard') as HTMLTableElement, board, rank);
    this.refreshMenuBest();
    this.showScreen('screen-gameover');
  }

  /** Linha do menu com a melhor partida do placar (escondida se ainda não houver nenhuma). */
  private refreshMenuBest(): void {
    const el = document.getElementById('menu-best')!;
    const best = loadLeaderboard()[0];
    el.classList.toggle('hidden', !best);
    if (best) el.textContent = `Melhor partida: ${formatScore(best.score)} pontos · setor ${String(best.sector).padStart(2, '0')}`;
  }

  private setPaused(paused: boolean): void {
    if (paused && this.state !== 'paused') {
      this.stateBeforePause = this.state;
      this.state = 'paused';
      this.input.releaseLock();
      this.showScreen('screen-pause');
    } else if (!paused && this.state === 'paused') {
      this.state = this.stateBeforePause;
      this.showScreen(null);
      this.lastFrame = performance.now();
    }
    this.refreshSectorReport();
  }

  private enterFullscreen(): void {
    const el = document.documentElement;
    if (document.fullscreenElement || !el.requestFullscreen) return;
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => {});
  }

  private openOptions(): void {
    const current = ['screen-menu', 'screen-pause', 'screen-gameover'].find((id) => !document.getElementById(id)!.classList.contains('hidden')) ?? null;
    this.showScreen(null, false);
    // A tecla O que abriu não pode ser lida no mesmo quadro como "fechar".
    this.input.consume('KeyO', 'Enter', 'NumpadEnter');
    this.options.open(current);
    this.refreshSectorReport();
  }

  private toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    saveSettings(this.settings);
    this.applySettings();
    this.options.render();
    this.hud.flash(this.settings.muted ? 'SOM DESLIGADO' : 'SOM LIGADO', 1);
  }

  /** Aplica as preferências do jogador (som, qualidade, mouse, toque). */
  private applySettings(): void {
    const s = this.settings;
    this.sound.volume = s.volume;
    this.sound.setMuted(s.muted);
    this.sound.music.setVolume(s.musicVolume);
    this.mouse.steerSensitivity = CONFIG.mouse.steerSensitivity * s.mouseSteer;
    this.mouse.throttleSensitivity = CONFIG.mouse.throttleSensitivity * s.mouseThrottle;
    this.mouse.invertY = s.invertY;
    this.cam.pitchDeg = s.cameraPitch;
    this.cam.distance = s.cameraDistance;
    // O toque é convertido em "pixels de mouse": a escala acompanha a sensibilidade atual do mouse.
    this.input.mouseScale = { steer: this.mouse.steerSensitivity, throttle: this.mouse.throttleSensitivity };
    this.input.touchSensitivity = { steer: s.touchSteer, throttle: s.touchThrottle };
    const auto = s.quality === 'auto';
    const preset: Quality = auto ? 'alto' : s.quality as Quality;
    // Na automática, só volta para alto se o jogador acabou de escolher; a descida automática é mantida.
    if (auto !== this.quality.auto || (!auto && preset !== this.quality.preset)) this.applyQuality(preset);
    this.quality.auto = auto;
    this.gui?.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  private showScreen(id: string | null, touchUi = true): void {
    if (!touchUi) {
      for (const sid of ['screen-menu', 'screen-pause', 'screen-gameover']) document.getElementById(sid)!.classList.add('hidden');
      this.input.showTouchUi(false);
      return;
    }
    this.input.showTouchUi(id === null && (this.state === 'playing' || this.state === 'dying'));
    for (const sid of ['screen-menu', 'screen-pause', 'screen-gameover']) {
      document.getElementById(sid)!.classList.toggle('hidden', sid !== id);
    }
  }

  // ---------- Visual ----------

  private updateVisuals(x: number, d: number, dt: number): void {
    const p = CONFIG.player;
    const z = -d;

    const throttle = (this.speed - p.speedMin) / (p.speedMax - p.speedMin);
    this.jet.root.position.set(x, p.altitude, z);
    this.jet.pose((-this.vx / p.lateralSpeed) * 0.6, throttle, this.time);
    this.cannon.render(p.altitude);
    this.enemyFire.render(this.time);

    // Câmera: atrás e acima, mirando um ponto à frente do jato.
    const c = this.cam;
    const pitch = THREE.MathUtils.degToRad(c.pitchDeg);
    // O ponto mirado à frente escala com a distância e a inclinação, para o jato ficar
    // sempre na mesma altura da tela (igual ao enquadramento padrão de CONFIG.camera).
    const base = CONFIG.camera;
    const lookAhead =
      (c.lookAhead * Math.sin(THREE.MathUtils.degToRad(base.framePitchDeg)) * c.distance) / (base.frameDistance * Math.sin(pitch));
    this.camX += (x * c.lateralFollow + this.model.center(d + lookAhead) * (1 - c.lateralFollow) - this.camX) * Math.min(1, dt * 4);
    const target = this.tmpV.set(this.camX, 0, z - lookAhead);
    const jitter = this.shake * this.shake * 1.6;
    this.camera.position.set(
      target.x + (Math.random() - 0.5) * jitter,
      target.y + Math.sin(pitch) * c.distance + (Math.random() - 0.5) * jitter,
      target.z + Math.cos(pitch) * c.distance,
    );
    this.camera.lookAt(target);
    if (this.camera.fov !== c.fov) {
      this.camera.fov = c.fov;
      this.camera.updateProjectionMatrix();
      this.updateParticleScale();
    }
    this.fog.near = c.fogNear;
    this.fog.far = c.fogFar;

    this.applyAtmosphere(d + lookAhead);
    this.sun.position.copy(target).add(SUN_OFFSET);
    this.sun.target.position.copy(target);
    this.water.position.set(this.camX, 0, z - 300);

    this.visibleRange = this.measureVisibleRange(d);
    this.updateThreatMarker();

    if (this.state !== 'menu') {
      this.hud.update({
        score: Math.floor(this.score),
        hiScore: Math.floor(this.hiScore),
        stage: this.bridgesDestroyed + 1,
        sector: biomeOfSector(Math.floor(d / CONFIG.world.sectorLength)).label,
        lives: this.lives,
        bombs: this.bombs,
        fuel: this.fuel,
        speed: (this.speed - p.speedMin) / (p.speedMax - p.speedMin),
        lever: this.input.pointerControl ? (this.throttleLever + 1) / 2 : null,
      });
    }
  }

  /**
   * Jato inimigo vindo, mas ainda acima da área visível (ou atrás do painel do HUD):
   * mostra um marcador na borda superior, na posição lateral dele.
   */
  private updateThreatMarker(): void {
    let px: number | null = null;
    if (this.state === 'playing') {
      const top = this.hud.topPanelBottom();
      for (const e of this.entities.list) {
        if (e.kind !== 'jet' || !e.alive || !e.active || e.d < this.d) continue;
        const ndc = this.markerV.set(e.x, e.y, -e.d).project(this.camera);
        const sy = ((1 - ndc.y) / 2) * window.innerHeight;
        if (sy > top + 20) continue; // já visível
        const sx = ((ndc.x + 1) / 2) * window.innerWidth;
        px = Math.min(window.innerWidth - 30, Math.max(30, sx));
        break;
      }
    }
    this.hud.threatAt(px);
  }

  /** Céu, névoa, luzes e água do ambiente na distância d (misturados perto das pontes). */
  private applyAtmosphere(d: number): void {
    const a = atmosphereAt(d, this.atmosphere);
    (this.scene.background as THREE.Color).copy(a.sky);
    this.fog.color.copy(a.sky);
    this.sun.color.copy(a.sun);
    this.sun.intensity = a.sunIntensity;
    this.hemi.color.copy(a.hemiSky);
    this.hemi.groundColor.copy(a.hemiGround);
    this.hemi.intensity = a.hemiIntensity;
    (this.water.material as THREE.MeshStandardMaterial).color.copy(a.water);
    shallowColor.value.copy(a.shallow);
  }

  /** Distância à frente do jato visível na borda superior da tela, limitada pela névoa. */
  private measureVisibleRange(d: number): number {
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2(0, 1), this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.waterPlane, new THREE.Vector3());
    const fogLimit = this.cam.fogFar * 0.85;
    if (!hit) return fogLimit;
    const toHit = hit.distanceTo(this.camera.position);
    const ahead = -hit.z - d;
    return toHit > fogLimit ? ahead * (fogLimit / toHit) : ahead;
  }

  // ---------- Depuração ----------

  private async loadGui(): Promise<void> {
    if (this.gui || this.guiLoading) return;
    this.guiLoading = true;
    const { default: GUIClass } = await import('lil-gui');
    this.gui = this.buildGui(GUIClass);
    this.guiLoading = false;
  }

  private buildGui(GUIClass: typeof GUI): GUI {
    const gui = new GUIClass({ title: 'Ajustes (G)' });
    const cam = gui.addFolder('Câmera');
    cam.add(this.cam, 'pitchDeg', 20, 89, 1).name('inclinação (°)');
    cam.add(this.cam, 'distance', 30, 180, 1).name('distância');
    cam.add(this.cam, 'fov', 20, 75, 1).name('FOV (°)');
    cam.add(this.cam, 'lookAhead', -10, 90, 1).name('mira à frente');
    cam.add(this.cam, 'lateralFollow', 0, 1, 0.05).name('segue jato (lateral)');
    cam.add(this.cam, 'fogNear', 50, 600, 5).name('névoa início');
    cam.add(this.cam, 'fogFar', 100, 1000, 5).name('névoa fim');
    cam
      .add({ reset: () => (Object.assign(this.cam, CONFIG.camera), gui.controllersRecursive().forEach((c) => c.updateDisplay())) }, 'reset')
      .name('restaurar padrão');
    cam.close();

    const game = gui.addFolder('Jogo');
    game.add(this.debug, 'invincible').name('invencível');
    game.add(this.debug, 'infiniteFuel').name('combustível infinito');
    game.add(this.debug, 'infiniteBombs').name('bombas infinitas');
    game.add({ skip: () => this.skipToNextBridge() }, 'skip').name('ir para a próxima ponte');
    game.add(this.debug, 'seed', 1, 99999, 1).name('semente do rio');
    game.add({ regen: () => this.regenerate() }, 'regen').name('gerar novo rio');

    const mouse = gui.addFolder('Mouse');
    mouse.add(this.mouse, 'steerSensitivity', 0.01, 0.2, 0.005).name('sensibilidade lateral');
    mouse.add(this.mouse, 'throttleSensitivity', 0.001, 0.015, 0.0005).name('sensibilidade aceleração');
    mouse.add(this.mouse, 'invertY').name('inverter frente/trás');

    const audio = gui.addFolder('Som');
    audio.add(this.sound, 'volume', 0, 1, 0.05).name('volume').onChange(() => this.sound.applyVolume());
    audio.add({ mute: () => this.toggleMute() }, 'mute').name('ligar/desligar (M)');

    const quality = gui.addFolder('Qualidade');
    quality
      .add(this.quality, 'preset', Object.keys(QUALITY))
      .name('preset')
      .onChange((q: Quality) => {
        this.applyQuality(q);
        quality.controllers.forEach((c) => c.updateDisplay());
      });
    quality.add(this.quality, 'auto').name('ajuste automático');
    quality.add(this.quality, 'bloom').name('brilho (bloom)').onChange((on: boolean) => this.post.setBloom(on));
    quality.add(this.quality, 'ao').name('oclusão (AO)').onChange((on: boolean) => this.post.setAO(on));
    quality.add(this.quality, 'shadows').name('sombras').onChange((on: boolean) => this.setShadows(on));
    return gui;
  }

  /**
   * Se a média de quadros ficar abaixo de ~42 fps por 2 s durante o jogo, desce um nível de qualidade.
   * Quadros muito longos (aba em segundo plano, travadas pontuais) são ignorados.
   */
  private autoQuality(dt: number): void {
    if (!this.quality.auto || this.state !== 'playing' || document.hidden || dt >= 0.1) return;
    this.frameTimeSum += dt;
    if (++this.frameSamples < 120) return;
    const avg = this.frameTimeSum / this.frameSamples;
    this.frameSamples = 0;
    this.frameTimeSum = 0;
    if (avg <= 1 / 42) return;
    const next: Quality | null = this.quality.preset === 'alto' ? 'médio' : this.quality.preset === 'médio' ? 'baixo' : null;
    if (!next) return;
    this.applyQuality(next);
    this.gui?.controllersRecursive().forEach((c) => c.updateDisplay());
    this.hud.flash(`QUALIDADE: ${next.toUpperCase()}`, 1.5);
  }

  private applyQuality(q: Quality): void {
    const preset = QUALITY[q];
    this.quality.preset = q;
    this.quality.bloom = preset.bloom;
    this.quality.shadows = preset.shadows;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset.pixelRatio));
    this.post.setBloom(preset.bloom);
    this.post.setAO(preset.ao);
    this.quality.ao = preset.ao;
    this.post.setMsaa(preset.msaa);
    if (this.sun.shadow.mapSize.x !== preset.shadowMap) {
      this.sun.shadow.mapSize.set(preset.shadowMap, preset.shadowMap);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.setShadows(preset.shadows);
    this.resize();
  }

  private setShadows(on: boolean): void {
    this.renderer.shadowMap.enabled = on;
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).needsUpdate = true;
    });
  }

  private toggleDebug(): void {
    if (!this.gui) {
      // Primeira vez (versão publicada): baixa o painel e mostra.
      void this.loadGui().then(() => this.readout.classList.remove('hidden'));
      return;
    }
    const hidden = this.gui._hidden;
    this.gui.show(hidden);
    this.readout.classList.toggle('hidden', !hidden);
  }

  private skipToNextBridge(): void {
    if (this.state !== 'playing') return;
    const sl = CONFIG.world.sectorLength;
    const next = (this.entities.lastBridgeDestroyed + 1) * sl;
    this.respawnAt(Math.max(this.d, next - 220));
  }

  private regenerate(): void {
    this.model = new RiverModel(this.debug.seed);
    this.world.setModel(this.model);
    this.entities.setModel(this.model);
    if (this.state === 'menu') this.resetRun();
    else this.startRun();
  }

  private updateReadout(): void {
    if (this.readout.classList.contains('hidden')) return;
    const w = this.model.width(this.d);
    const seconds = this.visibleRange / Math.max(this.speed, 1);
    const info = this.renderer.info.render;
    const alive = this.entities.list.filter((e) => e.alive).length;
    this.readout.textContent = [
      `fps          ${this.fps.toFixed(0)}   draw calls ${info.calls}   tri ${(info.triangles / 1000).toFixed(0)}k`,
      `distância    ${this.d.toFixed(0)} m   próxima ponte ${((this.entities.lastBridgeDestroyed + 1) * CONFIG.world.sectorLength - this.d).toFixed(0)} m`,
      `velocidade   ${this.speed.toFixed(1)} m/s`,
      `largura rio  ${w.toFixed(1)} m`,
      `alcance      ${this.visibleRange.toFixed(0)} m à frente ≈ ${seconds.toFixed(1)} s de reação`,
      `combustível  ${(this.fuel * 100).toFixed(0)}%${this.refueling ? '  (abastecendo)' : ''}`,
      `entidades    ${alive}   bombas ${this.bombs}   partículas ${this.effects.particleCount}`,
      `mouse        ${this.input.locked ? `capturado · alavanca ${(this.throttleLever * 100).toFixed(0)}%` : 'livre (clique para capturar)'}`,
      `estado       ${this.state}${this.state === 'dying' ? ` (${this.deathCause})` : ''}`,
    ].join('\n');
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateParticleScale();
  }

  private updateParticleScale(): void {
    this.effects.setViewport(this.renderer.getDrawingBufferSize(new THREE.Vector2()).y, this.camera.fov);
  }
}

/** Compara o script principal desta página com o da página publicada agora (rede ou cache novo). */
async function isPublishedDifferent(): Promise<boolean> {
  const mainScript = (doc: Document) => doc.querySelector<HTMLScriptElement>('script[type="module"][src]')?.getAttribute('src') ?? '';
  try {
    const html = await (await fetch('./', { cache: 'no-store' })).text();
    const published = mainScript(new DOMParser().parseFromString(html, 'text/html'));
    return !!published && published !== mainScript(document);
  } catch {
    return false;
  }
}

document.getElementById('menu-version')!.textContent = `versão ${__APP_VERSION__}`;

const game = new Game(document.getElementById('game') as HTMLCanvasElement);

// Versão publicada: cache offline (service worker gerado no build) para jogar sem internet
// e instalar como app. Quando uma versão nova é publicada, o jogo aberto avisa.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // Já havia uma versão controlando a página? (Na primeira visita, a primeira troca é só a instalação.)
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        // App que fica aberto (ou volta do segundo plano): procura atualização ao voltar à tela.
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) reg.update().catch(() => {});
        });
      })
      .catch(() => {});
    // Um service worker novo assumiu: a página ainda roda o código antigo, então oferece recarregar.
    // Só avisa se o código publicado for outro: ao abrir com internet a página já vem nova
    // (rede primeiro) e não há o que atualizar.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        void isPublishedDifferent().then((differs) => {
          if (differs) game.notifyUpdate();
        });
      }
      hadController = true;
    });
  });
}
if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
if (import.meta.env.DEV) document.getElementById('debug-readout')!.classList.remove('hidden');
