import { simulatePayoff, type SimDebt } from './payoff-simulation';

const FROM = '2027-01';

function debt(partial: Partial<SimDebt> & Pick<SimDebt, 'id'>): SimDebt {
    return {
        name: partial.id,
        rate: 0,
        balance: 1000,
        installment: 100,
        schedule: null,
        startMonth: FROM,
        ...partial,
    };
}

describe('simulatePayoff', () => {
    it('sem juros, quita em saldo ÷ parcela meses', () => {
        const result = simulatePayoff([debt({ id: 'a' })], 'MINIMUM', { fromMonth: FROM });
        expect(result.monthsToPayoff).toBe(10);
        expect(result.payoffMonth).toBe('2027-10');
        expect(result.totalInterest).toBe(0);
        expect(result.totalPaid).toBeCloseTo(1000, 2);
    });

    it('com juros, aplica a taxa sobre o saldo antes da parcela', () => {
        const result = simulatePayoff([debt({ id: 'a', rate: 0.1, installment: 600 })], 'MINIMUM', {
            fromMonth: FROM,
        });
        // mês 1: 1000 + 100 de juros − 600 = 500; mês 2: 500 + 50 − 550 = 0
        expect(result.timeline[0]).toEqual({ month: '2027-01', balance: 500 });
        expect(result.payoffMonth).toBe('2027-02');
        expect(result.totalInterest).toBeCloseTo(150, 2);
        expect(result.paymentsByMonth.get('2027-02')?.get('a')).toBeCloseTo(550, 2);
    });

    it('parcela menor que os juros nunca quita', () => {
        const result = simulatePayoff([debt({ id: 'a', rate: 0.1, installment: 50 })], 'MINIMUM', {
            fromMonth: FROM,
        });
        expect(result.payoffMonth).toBeNull();
        expect(result.monthsToPayoff).toBeNull();
    });

    it('não cobra nem juros nem parcela antes do início (carência)', () => {
        const result = simulatePayoff([debt({ id: 'a', rate: 0.1, startMonth: '2027-03' })], 'MINIMUM', {
            fromMonth: FROM,
        });
        expect(result.timeline[0].balance).toBe(1000);
        expect(result.timeline[1].balance).toBe(1000);
        expect(result.paymentsByMonth.get('2027-01')?.size).toBe(0);
    });

    it('com cronograma, paga o valor de cada mês', () => {
        const schedule = new Map([
            ['2027-01', 300],
            ['2027-02', 700],
        ]);
        const result = simulatePayoff([debt({ id: 'a', schedule })], 'MINIMUM', { fromMonth: FROM });
        expect(result.paymentsByMonth.get('2027-01')?.get('a')).toBe(300);
        expect(result.paymentsByMonth.get('2027-02')?.get('a')).toBe(700);
        expect(result.payoffMonth).toBe('2027-02');
    });

    describe('estratégias com extra', () => {
        const cara = debt({ id: 'cara', rate: 0.08, balance: 5000, installment: 450 }); // juros de 400 no 1º mês
        const pequena = debt({ id: 'pequena', rate: 0.02, balance: 600, installment: 100 });

        it('avalanche manda o extra para os juros mais altos', () => {
            const result = simulatePayoff([cara, pequena], 'AVALANCHE', { fromMonth: FROM, extraMonthly: 300 });
            const jan = result.paymentsByMonth.get('2027-01')!;
            expect(jan.get('cara')).toBeCloseTo(750, 2);
            expect(jan.get('pequena')).toBeCloseTo(100, 2);
        });

        it('bola de neve manda o extra para o menor saldo', () => {
            const result = simulatePayoff([cara, pequena], 'SNOWBALL', { fromMonth: FROM, extraMonthly: 300 });
            const jan = result.paymentsByMonth.get('2027-01')!;
            expect(jan.get('cara')).toBeCloseTo(450, 2);
            expect(jan.get('pequena')).toBeCloseTo(400, 2);
        });

        it('extra paga menos juros que só o mínimo', () => {
            const minimum = simulatePayoff([cara, pequena], 'MINIMUM', { fromMonth: FROM });
            const avalanche = simulatePayoff([cara, pequena], 'AVALANCHE', { fromMonth: FROM, extraMonthly: 300 });
            expect(avalanche.totalInterest).toBeLessThan(minimum.totalInterest);
            expect(avalanche.monthsToPayoff!).toBeLessThan(minimum.monthsToPayoff!);
        });

        it('a parcela de uma dívida quitada passa para a próxima (repasse)', () => {
            const a = debt({ id: 'a', balance: 100, installment: 100 });
            const b = debt({ id: 'b', balance: 1000, installment: 100 });
            const result = simulatePayoff([a, b], 'SNOWBALL', { fromMonth: FROM });
            // fevereiro: a parcela de "a" (já quitada) soma à de "b"
            expect(result.paymentsByMonth.get('2027-02')?.get('b')).toBeCloseTo(200, 2);
        });

        it('valor pontual entra só no mês dele', () => {
            const lumps = new Map([['2027-02', 1000]]);
            const result = simulatePayoff([pequena], 'AVALANCHE', { fromMonth: FROM, lumps });
            expect(result.payoffMonth).toBe('2027-02');
        });
    });

    // R2 do code review: parcelas vencidas e não pagas de meses anteriores
    // sumiam da simulação (previsão e plano de quitação).
    it('parcelas vencidas do cronograma entram no primeiro mês simulado', () => {
        const schedule = new Map([
            ['2026-12', 500], // venceu e não foi paga
            ['2027-01', 500],
        ]);
        const result = simulatePayoff([debt({ id: 'a', schedule, startMonth: '2026-12' })], 'MINIMUM', {
            fromMonth: FROM,
        });
        expect(result.paymentsByMonth.get('2027-01')?.get('a')).toBe(1000);
        expect(result.payoffMonth).toBe('2027-01');
    });

    it('parcela vencida não muda o cronograma original da dívida', () => {
        const schedule = new Map([
            ['2026-11', 200],
            ['2027-02', 300],
        ]);
        simulatePayoff([debt({ id: 'a', schedule, startMonth: '2026-11' })], 'MINIMUM', { fromMonth: FROM });
        expect([...schedule.entries()]).toEqual([
            ['2026-11', 200],
            ['2027-02', 300],
        ]);
    });
});