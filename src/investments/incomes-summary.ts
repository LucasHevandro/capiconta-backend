import { shiftMonth } from '../common/month';

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/**
 * Proventos dos últimos 12 meses (o atual incluso), mês a mês, com total e média.
 * Meses sem provento aparecem com zero, para o gráfico não pular meses.
 */
export function incomesByMonth(incomes: { date: string; amount: number }[], thisMonth: string) {
    const months = Array.from({ length: 12 }, (_, i) => shiftMonth(thisMonth, i - 11));
    const totals = new Map(months.map((m) => [m, 0]));
    for (const income of incomes) {
        const month = income.date.slice(0, 7);
        if (totals.has(month)) totals.set(month, totals.get(month)! + income.amount);
    }
    const byMonth = months.map((month) => ({ month, total: round2(totals.get(month)!) }));
    const total = round2(byMonth.reduce((sum, m) => sum + m.total, 0));
    return { byMonth, total, monthlyAverage: round2(total / 12) };
}

export interface AllocationItem {
    kind: string;
    value: number;
}

/** Fatias por tipo, na ordem fixa da tela; tipos sem valor ficam de fora. */
export function allocation(items: AllocationItem[], order: readonly string[]) {
    const total = items.reduce((sum, i) => sum + i.value, 0);
    return order
        .map((kind) => {
            const value = round2(items.filter((i) => i.kind === kind).reduce((sum, i) => sum + i.value, 0));
            return { kind, value, percent: total > 0 ? Math.round((value / total) * 1000) / 10 : 0 };
        })
        .filter((slice) => slice.value > 0);
}