import type { SimDebt } from '../debts/payoff-simulation';
import { cashDebtPayments } from './debt-cash';

/** Consignado na previsão: a parcela já sai do salário, então não conta de novo. */

const debt = (over: Partial<SimDebt>): SimDebt => ({
    id: 'd',
    name: 'Dívida',
    rate: 0.02,
    balance: 1000,
    installment: 100,
    schedule: null,
    startMonth: '2026-12',
    ...over,
});

describe('cashDebtPayments', () => {
    const emprestimo = debt({ id: 'emprestimo', installment: 450 });
    const consignado = debt({ id: 'consignado', installment: 380, payroll: true });

    it('dívida comum conta inteira; consignado não conta', () => {
        const payments = new Map([
            ['emprestimo', 450],
            ['consignado', 380],
        ]);

        expect(cashDebtPayments(payments, [emprestimo, consignado], '2027-01')).toBe(450);
    });

    it('extra mandado para o consignado sai da conta', () => {
        const payments = new Map([['consignado', 680]]); // parcela 380 + extra 300

        expect(cashDebtPayments(payments, [consignado], '2027-01')).toBe(300);
    });

    it('consignado com cronograma usa a parcela daquele mês', () => {
        const comCronograma = debt({
            id: 'consignado',
            payroll: true,
            schedule: new Map([['2027-01', 400], ['2027-02', 420]]),
        });
        const payments = new Map([['consignado', 420]]);

        expect(cashDebtPayments(payments, [comCronograma], '2027-02')).toBe(0);
    });

    it('mês sem pagamentos', () => {
        expect(cashDebtPayments(undefined, [emprestimo], '2027-01')).toBe(0);
    });
});