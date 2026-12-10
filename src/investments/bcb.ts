/**
 * Cliente da API de séries do Banco Central (SGS):
 * https://api.bcb.gov.br/dados/serie/bcdata.sgs.{codigo}/dados?formato=json&dataInicial=dd/MM/aaaa&dataFinal=dd/MM/aaaa
 * Séries diárias aceitam no máximo 10 anos por consulta.
 */

export const SGS_CODES = { CDI: 12, IPCA: 433 } as const;

const toBr = (date: string) => date.split('-').reverse().join('/');
const fromBr = (date: string) => date.split('/').reverse().join('-');

export interface SgsPoint {
    date: string; // AAAA-MM-DD
    value: number;
}

/** Converte a resposta do SGS; ignora linhas sem número. */
export function parseSgs(body: unknown): SgsPoint[] {
    if (!Array.isArray(body)) return [];
    const points: SgsPoint[] = [];
    for (const row of body) {
        if (!row || typeof row !== 'object') continue;
        const { data, valor } = row as { data?: unknown; valor?: unknown };
        if (typeof data !== 'string' || !/^\d{2}\/\d{2}\/\d{4}$/.test(data)) continue;
        const text = typeof valor === 'string' || typeof valor === 'number' ? String(valor).trim() : '';
        const value = Number(text.replace(',', '.'));
        if (!text || !Number.isFinite(value)) continue;
        points.push({ date: fromBr(data), value });
    }
    return points;
}

/** Divide [from, to] em janelas de até ~10 anos. */
export function sgsWindows(from: string, to: string, maxDays = 3600): [string, string][] {
    const windows: [string, string][] = [];
    let start = from;
    while (start <= to) {
        const endTime = Date.parse(`${start}T00:00:00Z`) + (maxDays - 1) * 86_400_000;
        const end = new Date(Math.min(endTime, Date.parse(`${to}T00:00:00Z`))).toISOString().slice(0, 10);
        windows.push([start, end]);
        start = new Date(Date.parse(`${end}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    }
    return windows;
}

/**
 * Busca uma janela. O SGS responde 404 quando não há valor no período (ex.: só fim de semana):
 * isso vira lista vazia. Outros erros sobem.
 */
export async function fetchSgs(code: number, from: string, to: string, fetchFn: typeof fetch = fetch): Promise<SgsPoint[]> {
    const url =
        `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${code}/dados` +
        `?formato=json&dataInicial=${toBr(from)}&dataFinal=${toBr(to)}`;
    const res = await fetchFn(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`Banco Central respondeu ${res.status} para a série ${code}`);
    return parseSgs(await res.json());
}