import type { Quality } from './post';

/**
 * Preferências do jogador, salvas no navegador (localStorage) e aplicadas ao abrir o jogo.
 * Sensibilidades são multiplicadores sobre os valores padrão de CONFIG (1 = padrão).
 */
export interface Settings {
  volume: number;
  muted: boolean;
  /** 'auto' começa em alto e desce sozinho se o jogo ficar lento. */
  quality: 'auto' | Quality;
  mouseSteer: number;
  mouseThrottle: number;
  invertY: boolean;
  touchSteer: number;
  touchThrottle: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  volume: 0.8,
  muted: false,
  quality: 'auto',
  mouseSteer: 1,
  mouseThrottle: 1,
  invertY: false,
  touchSteer: 1,
  touchThrottle: 1,
};

const KEY = 'canyon-strike.settings';
/** Chave antiga do som (antes do menu de opções). */
const OLD_MUTED_KEY = 'canyon-strike.muted';

export function loadSettings(): Settings {
  const s: Settings = { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings>;
      // Só aceita campos conhecidos e do tipo certo (o armazenamento pode estar velho ou editado à mão).
      for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
        if (typeof saved[k] === typeof DEFAULT_SETTINGS[k]) (s as unknown as Record<string, unknown>)[k] = saved[k];
      }
      if (!['auto', 'alto', 'médio', 'baixo'].includes(s.quality)) s.quality = 'auto';
    } else if (localStorage.getItem(OLD_MUTED_KEY) === '1') {
      s.muted = true;
    }
  } catch {
    // Armazenamento indisponível (modo privado) ou corrompido: usa o padrão.
  }
  return s;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    localStorage.removeItem(OLD_MUTED_KEY);
  } catch {
    // Sem armazenamento: as opções valem só nesta sessão.
  }
}
