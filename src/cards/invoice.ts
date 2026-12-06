import { dueDateFor, shiftMonth } from '../common/month';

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