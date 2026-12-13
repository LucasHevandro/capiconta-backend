import { monthlySummary, previousMonth } from './monthly-summary';

describe('previousMonth', () => {
    it('volta um mês, atravessando o ano', () => {
        expect(previousMonth('2026-12')).toBe('2026-11');
        expect(previousMonth('2027-01')).toBe('2026-12');
    });
});

describe('monthlySummary', () => {
    it('sobra, comparação com o mês anterior, maior gasto e o que mais subiu', () => {
        const s = monthlySummary({
            month: '2026-11',
            income: 6000,
            expense: 4100,
            previous: { income: 5800, expense: 3300 },
            categories: [
                { name: 'Mercado', amount: 1400, previous: 950 },
                { name: 'Lazer', amount: 900, previous: 310 },
                { name: 'Uber', amount: 90, previous: 150 },
            ],
        });
        expect(s?.subject).toBe('Novembro fechou com R$ 1.900,00 de sobra');
        expect(s?.highlights).toEqual([
            'Entradas: R$ 6.000,00 · Saídas: R$ 4.100,00',
            'Você gastou 24% a mais que no mês anterior (R$ 3.300,00).',
            'Maior gasto: Mercado, com R$ 1.400,00.',
            'Lazer subiu R$ 590,00 em relação ao mês anterior.',
        ]);
        expect(s?.pushBody).toBe('Entradas: R$ 6.000,00 · Saídas: R$ 4.100,00 Você gastou 24% a mais que no mês anterior (R$ 3.300,00).');
    });

    it('mês no vermelho e sem histórico', () => {
        const s = monthlySummary({
            month: '2027-01',
            income: 1000,
            expense: 1500,
            previous: null,
            categories: [{ name: 'Casa', amount: 1500, previous: 0 }],
        });
        expect(s?.subject).toBe('Janeiro fechou com R$ 500,00 a mais de gastos que entradas');
        expect(s?.highlights).toEqual(['Entradas: R$ 1.000,00 · Saídas: R$ 1.500,00', 'Maior gasto: Casa, com R$ 1.500,00.']);
    });

    it('mês sem movimento não gera resumo', () => {
        expect(monthlySummary({ month: '2026-11', income: 0, expense: 0, previous: null, categories: [] })).toBeNull();
    });
});