import { allocation, incomesByMonth } from './incomes-summary';

describe('incomesByMonth', () => {
    it('12 meses com zeros, total e média; fora da janela não conta', () => {
        const result = incomesByMonth(
            [
                { date: '2026-12-15', amount: 65 },
                { date: '2026-12-01', amount: 7.2 },
                { date: '2026-04-18', amount: 128.4 },
                { date: '2025-12-20', amount: 999 }, // 13 meses atrás
            ],
            '2026-12',
        );
        expect(result.byMonth).toHaveLength(12);
        expect(result.byMonth[0]).toEqual({ month: '2026-01', total: 0 });
        expect(result.byMonth[3]).toEqual({ month: '2026-04', total: 128.4 });
        expect(result.byMonth[11]).toEqual({ month: '2026-12', total: 72.2 });
        expect(result.total).toBe(200.6);
        expect(result.monthlyAverage).toBe(16.72);
    });
});

describe('allocation', () => {
    it('agrupa por tipo na ordem dada, com percentual de uma casa', () => {
        const order = ['FIXED_INCOME', 'STOCK', 'REIT', 'ETF', 'CRYPTO'];
        expect(
            allocation(
                [
                    { kind: 'STOCK', value: 4180 },
                    { kind: 'FIXED_INCOME', value: 26540 },
                    { kind: 'STOCK', value: 5000.4 },
                    { kind: 'CRYPTO', value: 0 },
                ],
                order,
            ),
        ).toEqual([
            { kind: 'FIXED_INCOME', value: 26540, percent: 74.3 },
            { kind: 'STOCK', value: 9180.4, percent: 25.7 },
        ]);
    });

    it('carteira vazia', () => {
        expect(allocation([], ['STOCK'])).toEqual([]);
    });
});