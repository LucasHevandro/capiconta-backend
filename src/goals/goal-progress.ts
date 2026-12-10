import { monthsBetween, shiftMonth } from '../common/month';

const EPSILON = 0.005;

/** Aporte (positivo) ou retirada (negativo), no mês em que aconteceu. */
export interface GoalMovement {
    month: string;
    value: number;
}

export interface GoalProgressInput {
    target: number;
    /** Mês em que a meta foi criada (AAAA-MM) */
    createdMonth: string;
    /** Mês do prazo, se houver */
    targetMonth: string | null;
    thisMonth: string;
    movements: GoalMovement[];
    /**
     * Valor que não veio de aporte, mas conta como guardado: o rendimento dos investimentos
     * ligados à meta (valor de hoje − o que foi aplicado neles). Não entra no ritmo.
     */
    extraSaved?: number;
}

/**
 * Quanto falta, ritmo e projeção de uma meta. Função pura: o service só busca a meta.
 *
 * Ritmo = média líquida por mês nos últimos meses: até 3, contando o atual, e nunca antes
 * da criação da meta ou do primeiro aporte (o que vier primeiro).
 */
export function goalProgress({ target, createdMonth, targetMonth, thisMonth, movements, extraSaved = 0 }: GoalProgressInput) {
    const saved = movements.reduce((sum, m) => sum + m.value, 0) + extraSaved;
    const remaining = Math.max(0, target - saved);
    const reached = saved >= target - EPSILON;

    const startMonth = movements.reduce((first, m) => (m.month < first ? m.month : first), createdMonth);
    const window = Math.max(1, Math.min(3, monthsBetween(startMonth, thisMonth) + 1));
    const windowStart = shiftMonth(thisMonth, -(window - 1));
    const recent = movements.filter((m) => m.month >= windowStart).reduce((sum, m) => sum + m.value, 0);
    const pace = recent / window;

    const projectedMonth =
        reached ? null : pace > EPSILON ? shiftMonth(thisMonth, Math.ceil(remaining / pace)) : null;

    let monthsLeft: number | null = null;
    let monthlyNeeded: number | null = null;
    let onTrack: boolean | null = null;
    if (targetMonth) {
        monthsLeft = Math.max(0, monthsBetween(thisMonth, targetMonth) + 1); // conta o mês atual
        monthlyNeeded = reached ? 0 : monthsLeft > 0 ? remaining / monthsLeft : remaining;
        onTrack = reached || (projectedMonth !== null && projectedMonth <= targetMonth);
    }

    return {
        saved,
        remaining,
        reached,
        percent: target > 0 ? Math.round((saved / target) * 100) : 0,
        pace,
        projectedMonth,
        monthsLeft,
        monthlyNeeded,
        onTrack,
    };
}