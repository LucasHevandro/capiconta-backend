import { estimateVariableSpending } from './variable-spending';

/** X1 do code review: a estimativa do gasto do dia a dia saiu do ForecastService. */

describe('estimateVariableSpending', () => {
    it('média dos últimos 3 meses com gasto', () => {
        const byMonth = new Map([
            ['2026-08', 900], // fora: mais de 3 meses antes (set, out e nov entram; setembro não teve gasto)
            ['2026-10', 1200],
            ['2026-11', 1800],
            ['2026-12', 300], // mês atual não entra na média
        ]);

        expect(estimateVariableSpending(byMonth, '2026-12', '2026-12-10')).toEqual({
            estimate: 1500,
            basis: 'LAST_MONTHS',
            basisMonths: 2,
            spentThisMonth: 300,
        });
    });

    it('sem histórico: ritmo do mês atual projetado para o mês inteiro', () => {
        const result = estimateVariableSpending(new Map([['2026-12', 500]]), '2026-12', '2026-12-20');

        // 500 em 20 dias → 25/dia × 31 dias
        expect(result).toMatchObject({ estimate: 775, basis: 'CURRENT_MONTH_PACE', basisMonths: 0 });
    });

    it('a projeção começa no 15º dia', () => {
        const result = estimateVariableSpending(new Map([['2026-12', 1500]]), '2026-12', '2026-12-15');

        // 1.500 em 15 dias → 100/dia × 31 dias
        expect(result).toMatchObject({ estimate: 3100, basis: 'CURRENT_MONTH_PACE' });
    });

    it('começo do mês: só o já gasto, sem projetar (aluguel no dia 7 não vira 8.600/mês)', () => {
        const result = estimateVariableSpending(new Map([['2026-12', 1950]]), '2026-12', '2026-12-07');

        expect(result).toEqual({
            estimate: 1950,
            basis: 'CURRENT_MONTH_SO_FAR',
            basisMonths: 0,
            spentThisMonth: 1950,
        });
    });

    it('nada gasto: zero', () => {
        expect(estimateVariableSpending(new Map(), '2026-12', '2026-12-10')).toMatchObject({
            estimate: 0,
            basis: 'NONE',
        });
    });
});