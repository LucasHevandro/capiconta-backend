import { Prisma } from '../generated/prisma/client';

type Num = number | Prisma.Decimal;

export interface PositionOperation {
    kind: 'BUY' | 'SELL';
    date: string; // AAAA-MM-DD
    quantity: Num;
    price: Num;
    fees?: Num;
}

export interface Position {
    quantity: number;
    /** Preço médio de compra, com as taxas das compras embutidas. */
    averagePrice: number;
    /** Quanto custou o que ainda está na carteira (quantidade × preço médio). */
    cost: number;
    /** Lucro ou prejuízo já realizado nas vendas, descontadas as taxas da venda. */
    realized: number;
    /** Data da primeira venda que passou da quantidade que havia; null se nunca passou. */
    oversoldAt: string | null;
}

const ZERO = new Prisma.Decimal(0);

/**
 * Posição de ações, FIIs, ETFs e cripto pelo método do preço médio (o da Receita):
 * - compra soma quantidade e custo (preço × quantidade + taxas);
 * - venda tira a quantidade pelo preço médio, que não muda, e realiza o resultado.
 * As operações são aplicadas por data; no mesmo dia, na ordem recebida.
 */
export function computePosition(operations: PositionOperation[]): Position {
    const sorted = operations
        .map((op, index) => ({ op, index }))
        .sort((a, b) => (a.op.date === b.op.date ? a.index - b.index : a.op.date < b.op.date ? -1 : 1))
        .map(({ op }) => op);

    let quantity = ZERO;
    let cost = ZERO;
    let realized = ZERO;
    let oversoldAt: string | null = null;

    for (const op of sorted) {
        const q = new Prisma.Decimal(op.quantity);
        const price = new Prisma.Decimal(op.price);
        const fees = new Prisma.Decimal(op.fees ?? 0);

        if (op.kind === 'BUY') {
            quantity = quantity.plus(q);
            cost = cost.plus(q.times(price)).plus(fees);
            continue;
        }

        if (q.greaterThan(quantity)) {
            oversoldAt ??= op.date;
            // Não deixa a posição ficar negativa: vende só o que havia
        }
        const sold = Prisma.Decimal.min(q, quantity);
        const average = quantity.isZero() ? ZERO : cost.dividedBy(quantity);
        const soldCost = sold.times(average);
        realized = realized.plus(sold.times(price)).minus(fees).minus(soldCost);
        cost = cost.minus(soldCost);
        quantity = quantity.minus(sold);
        if (quantity.isZero()) cost = ZERO; // zera resíduo de arredondamento
    }

    return {
        quantity: quantity.toDecimalPlaces(8).toNumber(),
        averagePrice: quantity.isZero() ? 0 : cost.dividedBy(quantity).toDecimalPlaces(6).toNumber(),
        cost: cost.toDecimalPlaces(2).toNumber(),
        realized: realized.toDecimalPlaces(2).toNumber(),
        oversoldAt,
    };
}