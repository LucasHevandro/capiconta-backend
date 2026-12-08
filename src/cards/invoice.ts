import { dueDateFor, shiftMonth } from '../common/month';
import { Prisma } from '../generated/prisma/client';

/**
 * Regras de fatura. A fatura é identificada pelo mês em que VENCE (AAAA-MM).
 *
 * Exemplo, fecha dia 3 e vence dia 10:
 *   compra em 02/12 → fatura 2026-12 (fecha 03/12, vence 10/12)
 *   compra em 03/12 → fatura 2027-01 (no dia do fechamento já vai para a próxima)
 *
 * Exemplo, fecha dia 25 e vence dia 5 (vencimento no mês seguinte ao fechamento):
 *   compra em 20/11 → fatura 2026-12 (fecha 25/11, vence 05/12)
 */
export interface CardCycle {
    closingDay: number;
    dueDay: number;
}

export function cardCycle(card: { closingDay: number | null; dueDay: number | null }): CardCycle {
    return { closingDay: card.closingDay ?? 1, dueDay: card.dueDay ?? 10 };
}

/** Data (AAAA-MM-DD) em que a fatura do mês fecha. */
export function closingDateFor(invoiceMonth: string, cycle: CardCycle): string {
    const closingMonth = cycle.dueDay > cycle.closingDay ? invoiceMonth : shiftMonth(invoiceMonth, -1);
    return dueDateFor(closingMonth, cycle.closingDay);
}

/** Data (AAAA-MM-DD) em que a fatura do mês vence. */
export function dueDateForInvoice(invoiceMonth: string, cycle: CardCycle): string {
    return dueDateFor(invoiceMonth, cycle.dueDay);
}

/**
 * Fatura de um lançamento numa conta: só cartão de crédito tem fatura.
 * Usado por todo lugar que cria lançamento (conta fixa, pagamento de dívida…)
 * para a fatura ficar gravada e não mudar se os dias do cartão mudarem depois.
 */
export function invoiceMonthForAccount(
    account: { type: string; closingDay: number | null; dueDay: number | null },
    date: string,
): string | null {
    return account.type === 'CREDIT_CARD' ? invoiceMonthFor(date, cardCycle(account)) : null;
}

/** Fatura em que cai uma compra feita na data: a primeira que fecha depois dela. */
export function invoiceMonthFor(date: string, cycle: CardCycle): string {
    let month = date.slice(0, 7);
    for (let i = 0; i < 4; i++) {
        if (date < closingDateFor(month, cycle)) return month;
        month = shiftMonth(month, 1);
    }
    return month;
}

/**
 * Crédito que chega à fatura do mês: o que sobrou das faturas anteriores
 * (pagamento a mais, estorno maior que as compras), menos o que as próprias
 * faturas seguintes já consumiram.
 *
 * netByMonth: por fatura, compras − estornos − pagamentos, em centavos.
 * Fatura anterior em aberto não passa dívida adiante: ela continua pendente na própria fatura.
 */
export function carriedCreditCents(netByMonth: Map<string, number>, month: string): number {
    let carry = 0;
    for (const previous of [...netByMonth.keys()].sort()) {
        if (previous >= month) break;
        carry = Math.max(0, carry - netByMonth.get(previous)!);
    }
    return carry;
}


export type InvoiceStatus = 'OPEN' | 'CLOSED' | 'PARTIAL' | 'PAID' | 'OVERDUE';

/** Totais de uma fatura. itemsCount = compras + estornos (pagamentos não contam). */
export interface InvoiceTotals {
    charges: Prisma.Decimal;
    credits: Prisma.Decimal;
    paid: Prisma.Decimal;
    itemsCount: number;
}

const ZERO = new Prisma.Decimal(0);

/** Diferença menor que meio centavo conta como zero. */
export const INVOICE_EPSILON = new Prisma.Decimal('0.005');

export const emptyInvoiceTotals = (): InvoiceTotals => ({ charges: ZERO, credits: ZERO, paid: ZERO, itemsCount: 0 });

/**
 * Fatura do mês a partir dos totais: quanto falta pagar e em que situação está.
 * - OPEN: ainda não fechou;
 * - PAID: fechou e não falta nada (crédito de faturas anteriores também abate);
 * - OVERDUE: venceu com valor em aberto;
 * - PARTIAL / CLOSED: fechou e falta pagar, com ou sem pagamento parcial.
 */
export function settleInvoice(
    month: string,
    cycle: CardCycle,
    totals: InvoiceTotals,
    previousCreditCents: number,
    today: string,
) {
    const { charges, credits, paid, itemsCount } = totals;
    const previousCredit = new Prisma.Decimal(previousCreditCents).dividedBy(100);

    const total = charges.minus(credits);
    const rawRemaining = total.minus(paid).minus(previousCredit);
    const remaining = rawRemaining.lt(0) ? ZERO : rawRemaining;
    const closingDate = closingDateFor(month, cycle);
    const dueDate = dueDateForInvoice(month, cycle);

    let status: InvoiceStatus;
    if (today < closingDate) status = 'OPEN';
    else if (remaining.lte(INVOICE_EPSILON)) status = 'PAID';
    else if (today > dueDate) status = 'OVERDUE';
    else if (paid.gt(0)) status = 'PARTIAL';
    else status = 'CLOSED';

    return { month, closingDate, dueDate, status, total, paid, previousCredit, remaining, itemsCount };
}