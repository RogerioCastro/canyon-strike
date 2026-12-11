/**
 * Placar dos 10 melhores, salvo no próprio aparelho (localStorage).
 * Cada partida encerrada vira uma entrada; só as 10 maiores pontuações ficam.
 */

export interface ScoreEntry {
  score: number;
  /** Setor alcançado (1 = primeiro). */
  sector: number;
  bridges: number;
  /** Distância percorrida, em metros. */
  distance: number;
  /** Data e hora no formato ISO. */
  date: string;
}

const KEY = 'canyon-strike.leaderboard';
export const LEADERBOARD_SIZE = 10;

export function loadLeaderboard(): ScoreEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((e) => e && Number.isFinite(e.score) && Number.isFinite(e.sector))
      .map((e) => ({
        score: Math.floor(e.score),
        sector: Math.max(1, Math.floor(e.sector)),
        bridges: Math.max(0, Math.floor(e.bridges ?? 0)),
        distance: Math.max(0, Number(e.distance) || 0),
        date: String(e.date ?? ''),
      }))
      .sort(compare)
      .slice(0, LEADERBOARD_SIZE);
  } catch {
    return [];
  }
}

/**
 * Registra uma partida. Devolve o placar atualizado e a posição da partida nele
 * (0 = primeiro lugar), ou -1 se não entrou entre os 10.
 */
export function submitScore(entry: ScoreEntry): { board: ScoreEntry[]; rank: number } {
  const board = loadLeaderboard();
  if (entry.score <= 0) return { board, rank: -1 };
  board.push(entry);
  board.sort(compare);
  const rank = board.indexOf(entry);
  const kept = board.slice(0, LEADERBOARD_SIZE);
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Sem armazenamento (navegação privada, cota): o placar vale só nesta sessão.
  }
  return { board: kept, rank: rank < LEADERBOARD_SIZE ? rank : -1 };
}

/** Maior pontuação primeiro; no empate, quem fez antes fica na frente. */
function compare(a: ScoreEntry, b: ScoreEntry): number {
  return b.score - a.score || a.date.localeCompare(b.date);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`;
}

export function formatScore(n: number): string {
  return Math.floor(n).toLocaleString('pt-BR');
}

/** Monta as linhas da tabela do placar; `highlight` é a posição da partida que acabou. */
export function renderLeaderboard(table: HTMLTableElement, board: ScoreEntry[], highlight = -1): void {
  const rows = board.map((e, i) => {
    const km = (e.distance / 1000).toFixed(1).replace('.', ',');
    const cls = i === highlight ? ' class="mine"' : '';
    return `<tr${cls}><td>${i + 1}º</td><td>${formatScore(e.score)}</td><td>${pad(e.sector)}</td><td>${km} km</td><td>${formatDate(e.date)}</td></tr>`;
  });
  table.innerHTML =
    `<thead><tr><th></th><th>Pontos</th><th>Setor</th><th>Distância</th><th>Data</th></tr></thead>` +
    `<tbody>${rows.join('') || '<tr><td colspan="5">Nenhuma partida ainda</td></tr>'}</tbody>`;
}
