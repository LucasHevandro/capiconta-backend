import { BudgetKind, type Prisma } from '../generated/prisma/client';

const EPSILON = 0.005;

export type BudgetStatus = 'OK' | 'WARNING' | 'OVER';

/** Gasto de uma categoria no mês. */
export interface CategoryActivity {
    spent: number;
    /** Gasto que não acompanha o ritmo do mês: conta fixa, parcela, dívida */
    spentFixed: number;
    /** Previstos não pagos + contas fixas ainda pendentes no mês */
    committed: number;
}

interface BudgetRow {
    categoryId: string;
    kind: BudgetKind;
    month: string;
    amount: Prisma.Decimal | null;
}

/**
 * Limite da categoria no mês: o ajuste do mês, senão o último padrão que começou até ele.
 * budgets: em ordem de mês (o padrão mais recente fica por último).
 */
export function resolveBudget(budgets: BudgetRow[], categoryId: string, month: string) {
    const own = budgets.filter((b) => b.categoryId === categoryId);
    const override = own.find((b) => b.kind === BudgetKind.MONTH && b.month === month);
    const current = own.filter((b) => b.kind === BudgetKind.DEFAULT).at(-1);
    const defaultAmount = current?.amount ? current.amount.toNumber() : null;

    return {
        amount: override ? (override.amount ? override.amount.toNumber() : null) : defaultAmount,
        source: override ? ('MONTH' as const) : ('DEFAULT' as const),
        defaultAmount,
        defaultSince: current?.month ?? null,
    };
}

/**
 * Situação de uma categoria com limite.
 * - OVER: o gasto já passou do limite;
 * - WARNING: gasto + comprometido passa do limite, ou chega a 80% dele;
 * - projeção (só no mês atual): o dia a dia segue o ritmo; fixas e previstos entram cheios.
 */
export function budgetLine(
    amount: number,
    act: CategoryActivity,
    time: { isCurrent: boolean; day: number; daysInMonth: number },
) {
    const used = act.spent + act.committed;
    const percent = amount > 0 ? Math.round((act.spent / amount) * 100) : act.spent > EPSILON ? 100 : 0;

    let status: BudgetStatus = 'OK';
    if (act.spent > amount + EPSILON) status = 'OVER';
    else if (used > amount + EPSILON || (amount > 0 && used >= amount * 0.8)) status = 'WARNING';

    let projected: number | null = null;
    if (time.isCurrent) {
        const variable = act.spent - act.spentFixed;
        const pace = (variable / Math.max(time.day, 1)) * time.daysInMonth;
        projected = act.spentFixed + act.committed + Math.max(variable, pace);
    }

    return { remaining: amount - used, percent, status, projected };
}