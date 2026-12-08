import { BadRequestException } from '@nestjs/common';
import { dueDateFor, formatDateOnly, monthRange, shiftDate, shiftMonth, toDateOnly, daysInMonth, monthsBetween } from './month';

describe('shiftMonth', () => {
    it('soma e subtrai meses atravessando o ano', () => {
        expect(shiftMonth('2026-12', 1)).toBe('2027-01');
        expect(shiftMonth('2027-01', -1)).toBe('2026-12');
        expect(shiftMonth('2026-06', 18)).toBe('2027-12');
        expect(shiftMonth('2026-06', 0)).toBe('2026-06');
    });
});

describe('dueDateFor', () => {
    it('usa o dia pedido quando ele existe no mês', () => {
        expect(dueDateFor('2026-12', 10)).toBe('2026-12-10');
        expect(dueDateFor('2026-12', 5)).toBe('2026-12-05');
    });

    it('cai no último dia em meses curtos', () => {
        expect(dueDateFor('2027-02', 31)).toBe('2027-02-28');
        expect(dueDateFor('2028-02', 31)).toBe('2028-02-29'); // bissexto
        expect(dueDateFor('2026-04', 31)).toBe('2026-04-30');
    });
});

describe('shiftDate', () => {
    it('mantém o dia quando dá', () => {
        expect(shiftDate('2026-12-15', 1)).toBe('2027-01-15');
    });

    it('ajusta o dia 31 para o fim do mês e volta ao 31 depois', () => {
        expect(shiftDate('2027-01-31', 1)).toBe('2027-02-28');
        expect(shiftDate('2027-01-31', 2)).toBe('2027-03-31');
    });
});

describe('monthRange', () => {
    it('devolve [início, fim) do mês em UTC', () => {
        const { start, end } = monthRange('2026-12');
        expect(start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
        expect(end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    });
});

describe('toDateOnly', () => {
    it('converte AAAA-MM-DD para meia-noite UTC', () => {
        expect(toDateOnly('2026-12-05').toISOString()).toBe('2026-12-05T00:00:00.000Z');
        expect(formatDateOnly(toDateOnly('2028-02-29'))).toBe('2028-02-29');
    });

    it('recusa datas que não existem', () => {
        expect(() => toDateOnly('2027-02-29')).toThrow(BadRequestException);
        expect(() => toDateOnly('2026-02-31')).toThrow(BadRequestException);
        expect(() => toDateOnly('2026-13-01')).toThrow(BadRequestException);
    });
});


describe('monthsBetween', () => {
    it.each([
        ['2026-12', '2027-03', 3],
        ['2026-05', '2026-05', 0],
        ['2027-01', '2026-11', -2],
    ])('%s → %s = %p', (from, to, months) => {
        expect(monthsBetween(from, to)).toBe(months);
    });
});

describe('daysInMonth', () => {
    it.each([
        ['2026-02', 28],
        ['2028-02', 29],
        ['2026-04', 30],
        ['2026-12', 31],
    ])('%s tem %p dias', (month, days) => {
        expect(daysInMonth(month)).toBe(days);
    });
});