import { daysInMonth, shiftMonth } from '../common/month';

export type VariableBasis = 'LAST_MONTHS' | 'CURRENT_MONTH_PACE' | 'MANUAL' | 'NONE';

/**
 * Estimativa do gasto do dia a dia de um mês. Função pura: o service só soma os gastos
 * por mês (AAAA-MM → total) e chama esta.
 *
 * - Média dos últimos 3 meses completos que têm algum gasto;
 * - sem histórico, o ritmo do mês atual projetado para o mês inteiro (mínimo: o já gasto);
 * - sem nada, zero.
 */
export function estimateVariableSpending(byMonth: Map<string, number>, start: string, today: string) {
    const spentThisMonth = byMonth.get(start) ?? 0;
    const previous = [1, 2, 3]
        .map((i) => byMonth.get(shiftMonth(start, -i)))
        .filter((v): v is number => v !== undefined);

    if (previous.length > 0) {
        return {
            estimate: previous.reduce((s, v) => s + v, 0) / previous.length,
            basis: 'LAST_MONTHS' as VariableBasis,
            basisMonths: previous.length,
            spentThisMonth,
        };
    }

    if (spentThisMonth > 0) {
        const day = Number(today.slice(8, 10));
        return {
            estimate: Math.max(spentThisMonth, (spentThisMonth / Math.max(day, 1)) * daysInMonth(start)),
            basis: 'CURRENT_MONTH_PACE' as VariableBasis,
            basisMonths: 0,
            spentThisMonth,
        };
    }

    return { estimate: 0, basis: 'NONE' as VariableBasis, basisMonths: 0, spentThisMonth };
}