import { monthEnd, monthlyTotals, monthsEndingAt, netWorthSeries, payslipLineTax, type ReportTx } from './reports';

const tx = (over: Partial<ReportTx>): ReportTx => ({
    type: 'EXPENSE',
    amount: 100,
    date: '2026-11-10',
    categoryId: 'mercado',
    accountId: 'nubank',
    destinationAccountId: null,
    ...over,
});

describe('meses', () => {
    it('conta para trás atravessando o ano', () => {
        expect(monthsEndingAt('2027-02', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    });

    it('último dia do mês, com fevereiro', () => {
        expect(monthEnd('2027-02')).toBe('2027-02-28');
        expect(monthEnd('2028-02')).toBe('2028-02-29');
        expect(monthEnd('2026-12')).toBe('2026-12-31');
    });
});

describe('monthlyTotals', () => {
    it('soma entradas e saídas por mês e as saídas por categoria, sem transferências', () => {
        const result = monthlyTotals(
            [
                tx({ type: 'INCOME', amount: 5000, categoryId: 'salario', date: '2026-11-05' }),
                tx({ amount: 300.1, date: '2026-11-08' }),
                tx({ amount: 200.2, date: '2026-12-08' }),
                tx({ amount: 80, categoryId: 'uber', date: '2026-12-09' }),
                tx({ type: 'TRANSFER', amount: 1000, categoryId: null, destinationAccountId: 'cartao', date: '2026-12-10' }),
                tx({ amount: 999, date: '2026-09-01' }), // fora do período
            ],
            ['2026-11', '2026-12'],
        );
        expect(result.income).toEqual([5000, 0]);
        expect(result.expense).toEqual([300.1, 280.2]);
        expect(result.categories).toEqual([
            { categoryId: 'mercado', values: [300.1, 200.2], total: 500.3 },
            { categoryId: 'uber', values: [0, 80], total: 80 },
        ]);
    });
});

describe('netWorthSeries', () => {
    const accounts = [
        { id: 'nubank', type: 'CHECKING', initialBalance: 1000 },
        { id: 'cartao', type: 'CREDIT_CARD', initialBalance: 0 },
        { id: 'aplicado', type: 'INVESTMENT', initialBalance: 0 },
    ];

    it('saldo no fim de cada mês, fatura negativa e investimento pelo aplicado sem foto', () => {
        const points = netWorthSeries(
            accounts,
            [
                tx({ type: 'INCOME', amount: 5000, date: '2026-11-05' }),
                tx({ amount: 400, accountId: 'cartao', date: '2026-11-20' }),
                tx({ type: 'TRANSFER', amount: 2000, destinationAccountId: 'aplicado', date: '2026-11-25' }),
                tx({ type: 'TRANSFER', amount: 400, destinationAccountId: 'cartao', date: '2026-12-10' }),
            ],
            [],
            ['2026-10', '2026-11', '2026-12'],
        );
        expect(points[0]).toEqual({ month: '2026-10', cash: 1000, cards: 0, investments: 0, total: 1000 });
        expect(points[1]).toEqual({ month: '2026-11', cash: 4000, cards: -400, investments: 2000, total: 5600 });
        expect(points[2]).toEqual({ month: '2026-12', cash: 3600, cards: 0, investments: 2000, total: 5600 });
    });

    it('com foto da carteira, o investimento vale o de mercado', () => {
        const points = netWorthSeries(
            accounts,
            [tx({ type: 'TRANSFER', amount: 2000, destinationAccountId: 'aplicado', date: '2026-11-25' })],
            [
                { date: '2026-11-30', value: 2050 },
                { date: '2026-12-31', value: 2120.5 },
            ],
            ['2026-11', '2026-12'],
        );
        expect(points.map((p) => p.investments)).toEqual([2050, 2120.5]);
        expect(points[1].total).toBe(-1000 + 2120.5);
    });
});

describe('payslipLineTax', () => {
    it('pelo modo do item e, sem item, pelo nome', () => {
        expect(payslipLineTax('INSS', 'Contribuição')).toBe('INSS');
        expect(payslipLineTax('FIXED', 'INSS')).toBeNull();
        expect(payslipLineTax(null, 'INSS sobre salário')).toBe('INSS');
        expect(payslipLineTax(null, 'IRRF')).toBe('IRRF');
        expect(payslipLineTax(null, 'Imposto de renda')).toBe('IRRF');
        expect(payslipLineTax(null, 'Plano de saúde')).toBeNull();
    });
});