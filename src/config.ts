/**
 * Valores de ajuste do protótipo. Unidades: 1 unidade ≈ 1 metro, tempo em segundos.
 * O eixo "d" é a distância percorrida rio acima. No mundo 3D, d cresce em direção a -Z.
 */
export const CONFIG = {
  seed: 1337,

  world: {
    /**
     * Forma do rio: soma de duas ondas suaves (distância entre curvas em m, desvio lateral em m).
     * Curvas longas e abertas: no máximo ~13° de inclinação, para o tiro reto alcançar
     * os inimigos à frente. (Antes: 420/55 + 140/18, com curvas de até ~30°.)
     */
    riverBigWave: 800,
    riverBigAmp: 65,
    riverSmallWave: 300,
    riverSmallAmp: 6,
    chunkLength: 120,
    chunksAhead: 4,
    chunksBehind: 1,
    rowSpacing: 2,
    sectorLength: 1200,
    /**
     * Largura normal do rio: no início e com dificuldade máxima. Cai pouco; o que aperta o
     * rio são as gargantas (abaixo), que vão e voltam.
     */
    widthStart: 78,
    widthEnd: 62,
    widthMin: 25,
    /**
     * Gargantas: trechos aleatórios em que o rio estreita e depois volta a alargar.
     * O rio é dividido em células de `narrowCell` m; cada uma tem uma chance (que cresce com a
     * dificuldade) de ter uma garganta de `narrowLength` m, com rampas suaves de `narrowRamp` m.
     * Largura no meio da garganta: de `narrowWidth[0]` (início) a `narrowWidth[1]` (máximo), ±10%.
     */
    narrowCell: 380,
    narrowChance: [0.12, 0.5] as [number, number],
    narrowLength: [140, 260] as [number, number],
    narrowRamp: 60,
    narrowWidth: [40, 28] as [number, number],
    /**
     * Curva de dificuldade, em setores percorridos (t): o maior entre 1 − e^(−t / difficultyRamp)
     * e t / difficultyFull. Sobe um pouco a cada ponte, mais nos primeiros setores, e chega ao
     * máximo no 8º setor (como antes, mas com o máximo mais difícil: tiros mais rápidos e rio
     * mais estreito). No meio de cada setor: 1º ≈ 15%, 2º ≈ 39%, 3º ≈ 56%, 4º ≈ 69%, 6º ≈ 87%, 8º = 100%.
     */
    difficultyRamp: 3,
    difficultyFull: 7.5,
  },

  player: {
    altitude: 6,
    /** Meia-largura usada na colisão (a envergadura visual é um pouco maior). */
    halfWidth: 3.0,
    halfLength: 3.5,
    lateralSpeed: 38,
    lateralAccel: 260,
    speedMin: 22,
    speedCruise: 40,
    speedMax: 70,
    speedAccel: 45,
  },

  fuel: {
    /** Fração do tanque gasta por segundo em velocidade de cruzeiro (tanque cheio ≈ 45 s). */
    drainPerSecond: 1 / 45,
    /** Com o depósito de 3 tanques (≈ 23 m sobre ele): ~22% por passagem no cruzeiro. */
    refillPerSecond: 0.37,
    lowThreshold: 0.25,
    criticalThreshold: 0.1,
    /** Probabilidade de um bloco de rio ter um depósito. */
    depotChance: 0.6,
  },

  /** Segundos que o quadro de resultado do setor fica na tela depois de cruzar a ponte. */
  sectorReportSeconds: 7,

  camera: {
    pitchDeg: 25,
    distance: 110,
    /**
     * Enquadramento de referência: com qualquer inclinação/distância, o ponto mirado à frente
     * é ajustado para o jato ficar na mesma altura da tela que teria a 38° e 85 m com `lookAhead`.
     */
    framePitchDeg: 38,
    frameDistance: 85,
    fov: 50,
    lookAhead: 22,
    lateralFollow: 0.55,
    fogNear: 220,
    fogFar: 540,
  },

  mouse: {
    /** Metros de deslocamento lateral por pixel de movimento do mouse. */
    steerSensitivity: 0.06,
    /** Quanto a alavanca de aceleração anda por pixel (−1 = mínimo, +1 = máximo; 250 px ≈ curso todo). */
    throttleSensitivity: 0.004,
    invertY: false,
    /** Quanto o alvo lateral pode se afastar do jato (evita "acumular" movimento). */
    maxLead: 20,
  },

  lives: 3,
  deathDuration: 1.6,
  extraLifeEvery: 10000,

  cannon: {
    /** Disparos por segundo (cada disparo sai das duas armas). */
    rate: 9,
    speed: 230,
    range: 250,
    /** Posição lateral das armas em relação ao centro do jato. */
    spread: 1.6,
  },

  bomb: {
    start: 3,
    max: 5,
    cooldown: 1.5,
    fallTime: 1.15,
    /**
     * Ponto de impacto = lead + velocidade × throwFactor × fallTime à frente do jato
     * (≈ 90 m na velocidade mínima, 128 m no cruzeiro, 190 m na máxima).
     */
    lead: 45,
    throwFactor: 1.8,
    radius: 9,
  },

  /**
   * Tiros inimigos: projéteis lentos e brilhantes, mirados na posição do jato no momento do disparo.
   * Dá para desviar andando de lado. Começam depois da zona de introdução e ficam mais frequentes com a dificuldade.
   */
  enemyFire: {
    /** Distância a partir da qual os inimigos começam a atirar. */
    startDistance: 700,
    /**
     * Velocidade do projétil (m/s) no sentido do jato, no início e com dificuldade máxima;
     * a aproximação real soma a velocidade do jato.
     */
    speed: [32, 50] as [number, number],
    /** Faixa à frente do jato em que o inimigo atira (o limite de longe cresce com a dificuldade). */
    minRange: 70,
    maxRange: [200, 225] as [number, number],
    /**
     * Atraso do primeiro disparo depois de entrar no alcance (s, mínimo + parte sorteada).
     * Com a dificuldade o atraso encolhe até `firstShotScale` do valor inicial.
     */
    firstShot: [0.6, 1.5] as [number, number],
    firstShotScale: 0.7,
    /** Intervalo entre disparos, no início e com dificuldade máxima. */
    heliCooldown: [3.2, 1.4] as [number, number],
    boatCooldown: [4.5, 2.0] as [number, number],
    /** Aviso visual antes do disparo (s). */
    windup: 0.45,
    /** Raio de acerto do projétil. */
    radius: 1.0,
    /** Parte das lanchas com artilheiro ativo, no início e com dificuldade máxima. */
    boatShooterChance: [0.5, 0.75] as [number, number],
  },

  enemies: {
    /** Inimigos começam a se mover quando estão a esta distância à frente. */
    activationRange: 260,
    /** Sem inimigos nos primeiros metros após o ponto de partida/renascimento. */
    safeZone: 150,
    /** Distância mínima entre um inimigo e uma ponte. */
    bridgeClearance: 55,
    crateChance: 0.12,
  },

  /** Bateria antiaérea na beira do rio: blindada contra o canhão, só a bomba destrói. */
  aa: {
    /** Aparece a partir desta distância (2º setor). */
    startDistance: 1200,
    /** Chance por bloco de 120 m, no início e com dificuldade máxima. */
    chance: [0.32, 0.6] as [number, number],
    /** Rajada: tiros por disparo e intervalo entre eles (s). */
    burst: 3,
    burstGap: 0.14,
    cooldown: [3.0, 1.4] as [number, number],
    maxRange: 230,
  },

  /** Jato inimigo que desce o rio de frente, em ziguezague. */
  enemyJet: {
    /** Aparece a partir desta distância (3º setor). */
    startDistance: 2400,
    chance: [0.1, 0.3] as [number, number],
    /** Começa a vir quando o jogador está a esta distância. */
    triggerRange: 430,
    /** A aproximação real soma a velocidade do jogador (~40): ≈ 70 m/s. */
    speed: 30,
    /** Amplitude (fração da meia-largura do rio) e frequência do ziguezague. */
    weave: 0.45,
    weaveRate: 1.3,
  },

  bridge: {
    hp: 3,
    reinforcedHp: 45,
    /** A cada quantas pontes uma é reforçada. */
    reinforcedEvery: 3,
    /** Largura mínima/máxima do rio sob as pontes. */
    minWidth: 40,
    maxWidth: 58,
  },

  points: {
    boat: 30,
    heli: 60,
    depot: 80,
    truck: 100,
    bridge: 500,
    aa: 150,
    jet: 120,
  },
} as const;

export type CameraSettings = { -readonly [K in keyof typeof CONFIG.camera]: number };
