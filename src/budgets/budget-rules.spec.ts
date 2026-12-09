import { Prisma } from '../generated/prisma/client';
import { budgetLine, resolveBudget } from './budget-rules';

/** X1 do code review: limite, situação e projeção do orçamento saíram do BudgetsService. */

const D = (v: number) => new Prisma.Decimal(v);
const budget = (kind: 'DEFAULT' | 'MONTH', month: string, amount: number | null, categoryId = 'mercado') => ({
    categoryId,
    kind,
    month,
    amount: amount === null ? null : D(amount),
});

describe('resolveBudget', () => {
    // em ordem de mês, como vem do banco
    const budgets = [
        budget('DEFAULT', '2026-01', 800),
        budget('DEFAULT', '2026-06', 1000),
        budget('MONTH', '2026-12', 1500),
        budget('DEFAULT', '2026-01', 300, 'outra'),
    ];

    it('vale o último padrão que começou até o mês', () => {
        expect(resolveBudget(budgets.slice(0, 2), 'mercado', '2026-11')).toEqual({
            amount: 1000,
            source: 'DEFAULT',
            defaultAmount: 1000,
            defaultSince: '2026-06',
        });
    });

    it('ajuste do mês vence o padrão', () => {
        expect(resolveBudget(budgets, 'mercado', '2026-12')).toMatchObject({ amount: 1500, source: 'MONTH', defaultAmount: 1000 });
    });

    it('ajuste vazio no mês = sem limite naquele mês', () => {
        expect(resolveBudget([budget('DEFAULT', '2026-01', 800), budget('MONTH', '2026-12', null)], 'mercado', '2026-12').amount).toBeNull();
    });

    it('categoria sem orçamento', () => {
        expect(resolveBudget(budgets, 'lazer', '2026-12')).toMatchObject({ amount: null, defaultSince: null });
    });
});

describe('budgetLine', () => {
    const past = { isCurrent: false, day: 31, daysInMonth: 31 };

    it.each([
        ['folgado', { spent: 300, spentFixed: 0, committed: 100 }, 'OK'],
        ['chegou a 80% com o comprometido', { spent: 600, spentFixed: 0, committed: 200 }, 'WARNING'],
        ['comprometido passa do limite', { spent: 500, spentFixed: 0, committed: 600 }, 'WARNING'],
        ['gasto passou do limite', { spent: 1001, spentFixed: 0, committed: 0 }, 'OVER'],
    ])('%s', (_case, act, status) => {
        expect(budgetLine(1000, act, past).status).toBe(status);
    });

    it('percentual do gasto e quanto sobra (descontando o comprometido)', () => {
        expect(budgetLine(1000, { spent: 450, spentFixed: 0, committed: 150 }, past)).toMatchObject({
            percent: 45,
            remaining: 400,
            projected: null, // só o mês atual tem projeção
        });
    });

    it('projeção do mês atual: dia a dia pelo ritmo, fixas e previstos cheios', () => {
        const line = budgetLine(
            1000,
            { spent: 400, spentFixed: 100, committed: 50 },
            { isCurrent: true, day: 15, daysInMonth: 30 },
        );

        // variável 300 em 15 dias → 600 no mês; + 100 fixas + 50 previstos
        expect(line.projected).toBe(750);
    });

    it('começo do mês: sem projeção (a compra do mês no dia 8 não vira 2.000 no mês)', () => {
        const line = budgetLine(
            400,
            { spent: 450, spentFixed: 0, committed: 0 },
            { isCurrent: true, day: 8, daysInMonth: 31 },
        );

        expect(line.projected).toBeNull();
        expect(line.status).toBe('OVER'); // a situação continua valendo
    });

    it('sem limite e com gasto: 100%', () => {
        expect(budgetLine(0, { spent: 50, spentFixed: 0, committed: 0 }, past).percent).toBe(100);
    });
});