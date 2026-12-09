import { Prisma } from '../generated/prisma/client';
import {
    carriedCreditCents,
    cardCycle,
    closingDateFor,
    dueDateForInvoice,
    invoiceMonthFor,
    invoiceMonthForAccount,
    settleInvoice,
} from './invoice';

describe('fatura que fecha e vence no mesmo mês (fecha 3, vence 10)', () => {
    const cycle = { closingDay: 3, dueDay: 10 };

    it('fecha e vence no próprio mês da fatura', () => {
        expect(closingDateFor('2026-12', cycle)).toBe('2026-12-03');
        expect(dueDateForInvoice('2026-12', cycle)).toBe('2026-12-10');
    });

    it('compra antes do fechamento cai na fatura do mês', () => {
        expect(invoiceMonthFor('2026-12-02', cycle)).toBe('2026-12');
    });

    it('compra no dia do fechamento já vai para a próxima', () => {
        expect(invoiceMonthFor('2026-12-03', cycle)).toBe('2027-01');
    });

    it('compra no fim do ano vai para janeiro', () => {
        expect(invoiceMonthFor('2026-12-28', cycle)).toBe('2027-01');
    });
});

describe('fatura que vence no mês seguinte ao fechamento (fecha 25, vence 5)', () => {
    const cycle = { closingDay: 25, dueDay: 5 };

    it('fecha no mês anterior ao vencimento', () => {
        expect(closingDateFor('2026-12', cycle)).toBe('2026-11-25');
        expect(dueDateForInvoice('2026-12', cycle)).toBe('2026-12-05');
    });

    it('compra antes do fechamento vence no mês seguinte', () => {
        expect(invoiceMonthFor('2026-11-20', cycle)).toBe('2026-12');
    });

    it('compra depois do fechamento pula um mês', () => {
        expect(invoiceMonthFor('2026-11-25', cycle)).toBe('2027-01');
        expect(invoiceMonthFor('2026-11-30', cycle)).toBe('2027-01');
    });
});

describe('dias que não existem em todo mês', () => {
    it('fechamento dia 31 vira o último dia de fevereiro', () => {
        const cycle = { closingDay: 31, dueDay: 8 };
        // fatura de março fecha em fevereiro (vencimento antes do fechamento)
        expect(closingDateFor('2027-03', cycle)).toBe('2027-02-28');
        expect(invoiceMonthFor('2027-02-27', cycle)).toBe('2027-03');
        expect(invoiceMonthFor('2027-02-28', cycle)).toBe('2027-04');
    });

    it('vencimento dia 31 vira 30 em abril', () => {
        expect(dueDateForInvoice('2026-04', { closingDay: 20, dueDay: 31 })).toBe('2026-04-30');
    });
});

describe('cardCycle', () => {
    it('usa os padrões quando o cartão não tem dias', () => {
        expect(cardCycle({ closingDay: null, dueDay: null })).toEqual({ closingDay: 1, dueDay: 10 });
        expect(cardCycle({ closingDay: 3, dueDay: 10 })).toEqual({ closingDay: 3, dueDay: 10 });
    });
});

describe('invoiceMonthForAccount', () => {
    it('cartão de crédito usa a fatura pela data e pelos dias do cartão', () => {
        expect(invoiceMonthForAccount({ type: 'CREDIT_CARD', closingDay: 3, dueDay: 10 }, '2026-12-03')).toBe('2027-01');
    });

    it('conta comum não tem fatura', () => {
        expect(invoiceMonthForAccount({ type: 'CHECKING', closingDay: null, dueDay: null }, '2026-12-03')).toBeNull();
    });
});

describe('carriedCreditCents (R4: crédito passa para a fatura seguinte)', () => {
    const net = (entries: [string, number][]) => new Map(entries);

    it('sem faturas anteriores não há crédito', () => {
        expect(carriedCreditCents(net([['2026-12', 30000]]), '2026-12')).toBe(0);
    });

    it('pagamento a mais vira crédito na fatura seguinte', () => {
        // dezembro: compras de 300, pagou 350 → sobra 50
        expect(carriedCreditCents(net([['2026-12', -5000], ['2027-01', 20000]]), '2027-01')).toBe(5000);
    });

    it('o crédito é consumido pela fatura que o recebe', () => {
        // sobra 50 em dez.; jan. deve 200 e usa os 50; fev. não recebe nada
        const months = net([['2026-12', -5000], ['2027-01', 20000], ['2027-02', 10000]]);
        expect(carriedCreditCents(months, '2027-02')).toBe(0);
    });

    it('crédito maior que a fatura seguinte continua passando adiante', () => {
        // sobra 500 em dez.; jan. deve 200 → fev. recebe 300
        const months = net([['2026-12', -50000], ['2027-01', 20000], ['2027-02', 10000]]);
        expect(carriedCreditCents(months, '2027-02')).toBe(30000);
    });

    it('fatura anterior em aberto não vira dívida na seguinte', () => {
        const months = net([['2026-12', 30000], ['2027-01', 10000]]);
        expect(carriedCreditCents(months, '2027-01')).toBe(0);
    });

    it('meses sem movimento no meio não perdem o crédito', () => {
        const months = net([['2026-10', -4000], ['2027-01', 10000]]);
        expect(carriedCreditCents(months, '2027-01')).toBe(4000);
    });
});


describe('settleInvoice', () => {
    // fecha dia 3, vence dia 10: a fatura 2026-12 fecha 03/12 e vence 10/12
    const cycle = { closingDay: 3, dueDay: 10 };
    const D = (v: number) => new Prisma.Decimal(v);
    const totals = (charges: number, credits = 0, paid = 0) => ({ charges: D(charges), credits: D(credits), paid: D(paid), itemsCount: 3 });

    it.each([
        ['antes de fechar', totals(500), 0, '2026-12-02', 'OPEN', '500.00'],
        ['fechada, sem pagamento', totals(500), 0, '2026-12-05', 'CLOSED', '500.00'],
        ['fechada, paga em parte', totals(500, 0, 200), 0, '2026-12-05', 'PARTIAL', '300.00'],
        ['paga', totals(500, 0, 500), 0, '2026-12-05', 'PAID', '0.00'],
        ['vencida', totals(500, 0, 200), 0, '2026-12-11', 'OVERDUE', '300.00'],
        ['estorno abate', totals(500, 100, 400), 0, '2026-12-05', 'PAID', '0.00'],
        ['crédito da fatura anterior abate', totals(500), 50000, '2026-12-05', 'PAID', '0.00'],
    ])('%s', (_case, invoiceTotals, previousCreditCents, today, status, remaining) => {
        const invoice = settleInvoice('2026-12', cycle, invoiceTotals, previousCreditCents, today);

        expect(invoice.status).toBe(status);
        expect(invoice.remaining.toFixed(2)).toBe(remaining);
        expect(invoice).toMatchObject({ closingDate: '2026-12-03', dueDate: '2026-12-10', itemsCount: 3 });
    });
});