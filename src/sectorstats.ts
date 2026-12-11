/**
 * Estatísticas de um setor (trecho entre duas pontes) e recordes por setor salvos no navegador.
 * Um setor termina quando o jato passa pela ponte destruída que o fecha.
 */
export interface SectorStats {
  /** Número do setor (1 = do início até a ponte 01). */
  index: number;
  startScore: number;
  startTime: number;
  kills: number;
  bombsUsed: number;
  /** Depósitos destruídos neste setor (distâncias arredondadas). */
  depotsDestroyed: Set<number>;
  /** Fração do tanque reabastecida (1 = um tanque cheio). */
  fuelAdded: number;
  deaths: number;
}

export function newSectorStats(index: number, score: number, time: number): SectorStats {
  return { index, startScore: score, startTime: time, kills: 0, bombsUsed: 0, depotsDestroyed: new Set(), fuelAdded: 0, deaths: 0 };
}

/** v2: rio com curvas mais abertas (os recordes do rio antigo não são comparáveis). */
const RECORDS_KEY = 'canyon-strike.sectorRecords.v2';

function loadRecords(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(RECORDS_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Recorde de pontos de um setor (0 se ainda não há). */
export function sectorRecord(index: number): number {
  return Number(loadRecords()[index]) || 0;
}

/**
 * Registra os pontos do setor. Devolve o recorde anterior (0 se não havia)
 * e se este resultado é o novo recorde.
 */
export function recordSector(index: number, points: number): { previous: number; isRecord: boolean } {
  const records = loadRecords();
  const previous = Number(records[index]) || 0;
  const isRecord = points > previous;
  if (isRecord) {
    records[index] = points;
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
    } catch {
      // Sem armazenamento: o recorde vale só nesta sessão.
    }
  }
  return { previous, isRecord };
}
