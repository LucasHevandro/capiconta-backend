/**
 * Sugestões de lançamento a partir do histórico: o que a pessoa mais repete vira atalho
 * de um toque, e a lista inteira ajuda a tela a preencher categoria e conta pela descrição.
 * Funções puras: o service só busca os lançamentos recentes.
 */

export type SuggestionType = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface HistoryRow {
    type: SuggestionType;
    description: string;
    categoryId: string | null;
    accountId: string;
    destinationAccountId: string | null;
    amount: number;
    /** AAAA-MM-DD */
    date: string;
}

export interface Suggestion {
    type: SuggestionType;
    /** Como foi escrita da última vez */
    description: string;
    categoryId: string | null;
    accountId: string;
    destinationAccountId: string | null;
    /** O valor que mais se repete (ou o último, se nenhum se repete) */
    amount: number;
    /** O mesmo valor em pelo menos 60% das vezes: atalho pode salvar direto */
    sameAmount: boolean;
    count: number;
    lastDate: string;
}

/** "Café  da Manhã" → "cafe da manha": compara sem acento, caixa e espaços extras. */
export function normalizeDescription(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Valor mais frequente; empate fica com o mais recente (rows vêm do mais novo ao mais velho). */
function typicalAmount(amounts: number[]) {
    const counts = new Map<number, number>();
    for (const a of amounts) counts.set(a, (counts.get(a) ?? 0) + 1);
    let best = amounts[0];
    for (const a of amounts) if ((counts.get(a) ?? 0) > (counts.get(best) ?? 0)) best = a;
    return { amount: best, share: (counts.get(best) ?? 0) / amounts.length };
}

/**
 * Agrupa por tipo + descrição (sem acento) + categoria + conta(s) e ordena pelo uso:
 * cada vez nos últimos 30 dias vale 2, as mais antigas valem 1.
 * rows: do mais recente para o mais antigo.
 */
export function rankSuggestions(rows: HistoryRow[], today: string): Suggestion[] {
    const groups = new Map<string, { rows: HistoryRow[]; score: number }>();
    for (const row of rows) {
        const name = normalizeDescription(row.description);
        if (!name) continue;
        const key = [row.type, name, row.categoryId ?? '', row.accountId, row.destinationAccountId ?? ''].join('|');
        const group = groups.get(key) ?? { rows: [], score: 0 };
        group.rows.push(row);
        group.score += daysBetween(row.date, today) <= 30 ? 2 : 1;
        groups.set(key, group);
    }

    return [...groups.values()]
        .map(({ rows: list, score }) => {
            const { amount, share } = typicalAmount(list.map((r) => r.amount));
            const last = list[0];
            return {
                suggestion: {
                    type: last.type,
                    description: last.description.trim(),
                    categoryId: last.categoryId,
                    accountId: last.accountId,
                    destinationAccountId: last.destinationAccountId,
                    amount,
                    sameAmount: list.length >= 2 && share >= 0.6,
                    count: list.length,
                    lastDate: last.date,
                } satisfies Suggestion,
                score,
            };
        })
        .sort((a, b) => b.score - a.score || b.suggestion.lastDate.localeCompare(a.suggestion.lastDate))
        .map((s) => s.suggestion);
}

/** Atalhos: os mais usados que se repetiram pelo menos 3 vezes. */
export function pickShortcuts(ranked: Suggestion[], limit = 6): Suggestion[] {
    return ranked.filter((s) => s.count >= 3).slice(0, limit);
}