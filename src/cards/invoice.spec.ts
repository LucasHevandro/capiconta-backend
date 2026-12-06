import { cardCycle, closingDateFor, dueDateForInvoice, invoiceMonthFor } from './invoice';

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