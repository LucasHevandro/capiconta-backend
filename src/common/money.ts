import { Prisma } from '../generated/prisma/client';

/**
 * Arredondamento de dinheiro num lugar só. Antes cada módulo tinha o próprio
 * Math.round(v * 100) / 100, que erra metade dos casos de meio centavo por causa do
 * ponto flutuante (1.005 * 100 = 100.49999…, virava 1.00).
 *
 * O Decimal parte da forma decimal do número ("1.005") e arredonda meio centavo para
 * longe do zero: 1.005 → 1.01, −1.005 → −1.01.
 */
export function roundMoney(value: number | Prisma.Decimal): number {
    return new Prisma.Decimal(value).toDecimalPlaces(2).toNumber();
}

/** Valor para a resposta da API: "1234.50". Nunca devolve "-0.00". */
export function formatMoney(value: number | Prisma.Decimal): string {
    const text = new Prisma.Decimal(value).toDecimalPlaces(2).toFixed(2);
    return text === '-0.00' ? '0.00' : text;
}

/** Reais → centavos inteiros (para dividir parcelas sem perder centavo). */
export function toCents(value: number | Prisma.Decimal): number {
    return new Prisma.Decimal(value).times(100).toDecimalPlaces(0).toNumber();
}