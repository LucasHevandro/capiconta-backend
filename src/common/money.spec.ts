import { Prisma } from '../generated/prisma/client';
import { formatMoney, roundMoney, toCents } from './money';

/** X2 do code review: o arredondamento era repetido em 5 arquivos, com erro no meio centavo. */
describe('money', () => {
    it.each([
        [1.005, '1.01'], // Math.round(1.005 * 100) / 100 dava 1.00
        [2.675, '2.68'],
        [-1.005, '-1.01'],
        [0.1 + 0.2, '0.30'],
        [1234567.895, '1234567.90'],
        [-0.001, '0.00'], // nunca "-0.00"
        [0, '0.00'],
    ])('formatMoney(%p) = %s', (value, text) => {
        expect(formatMoney(value)).toBe(text);
    });

    it('aceita Decimal', () => {
        expect(formatMoney(new Prisma.Decimal('19.999'))).toBe('20.00');
        expect(roundMoney(new Prisma.Decimal('-3.335'))).toBe(-3.34);
    });

    it('roundMoney devolve número', () => {
        expect(roundMoney(10.125)).toBe(10.13);
    });

    it.each([
        [1.15, 115], // 1.15 * 100 = 114.99999…
        [19.99, 1999],
        [0.07, 7],
        [1000, 100000],
    ])('toCents(%p) = %p', (value, cents) => {
        expect(toCents(value)).toBe(cents);
    });
});