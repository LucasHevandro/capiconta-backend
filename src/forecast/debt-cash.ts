import type { SimDebt } from '../debts/payoff-simulation';

/**
 * Quanto das parcelas do mês sai da conta. A dívida descontada em folha (consignado)
 * já tem a parcela dentro do líquido do salário: na previsão, só entra o que passar
 * dela (o extra que a estratégia de quitação mandar para essa dívida).
 *
 * payments: pagamento simulado de cada dívida no mês (id → valor).
 */
export function cashDebtPayments(payments: Map<string, number> | undefined, debts: SimDebt[], month: string) {
    if (!payments) return 0;
    const byId = new Map(debts.map((d) => [d.id, d]));

    let total = 0;
    for (const [id, amount] of payments) {
        const debt = byId.get(id);
        if (debt?.payroll) {
            const installment = debt.schedule ? (debt.schedule.get(month) ?? 0) : debt.installment;
            total += Math.max(0, amount - installment);
        } else {
            total += amount;
        }
    }
    return total;
}