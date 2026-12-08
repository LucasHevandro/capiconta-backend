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
        const result = estimateVariableSpending(new Map([['2026-12', 500]]), '2026-12', '2026-12-10');

        // 500 em 10 dias → 50/dia × 31 dias
        expect(result).toMatchObject({ estimate: 1550, basis: 'CURRENT_MONTH_PACE', basisMonths: 0 });
    });

    it('nada gasto: zero', () => {
        expect(estimateVariableSpending(new Map(), '2026-12', '2026-12-10')).toMatchObject({
            estimate: 0,
            basis: 'NONE',
        });
    });
});