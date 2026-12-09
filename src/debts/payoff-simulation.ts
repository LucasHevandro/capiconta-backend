import { currentMonth, shiftMonth } from '../common/month';
import type { PayoffStrategy } from './dto/payoff-plan.dto';

/**
 * Simulador de quitação, sem acesso ao banco: recebe as dívidas já carregadas
 * e devolve mês a mês quanto se paga de cada uma. Usado pelo plano de quitação
 * e pela previsão.
 */

const MAX_MONTHS = 600; // 50 anos
const EPSILON = 0.005;

export type SimulationMode = PayoffStrategy | 'MINIMUM';

export interface SimDebt {
    id: string;
    name: string;
    rate: number; // 0.045
    balance: number;
    installment: number;
    /** Parcelas do cronograma ainda não pagas, por mês (AAAA-MM) */
    schedule: Map<string, number> | null;
    /** Primeiro mês em que há parcela a pagar */
    startMonth: string;
    /** Descontada em folha (consignado): a parcela sai do salário, não da conta */
    payroll?: boolean;
}

export interface SimulationResult {
    mode: SimulationMode;
    /** Mês da última parcela, ou null se não quita em 50 anos */
    payoffMonth: string | null;
    monthsToPayoff: number | null;
    totalInterest: number;
    totalPaid: number;
    /** Saldo total devido ao fim de cada mês */
    timeline: { month: string; balance: number }[];
    /** Quanto se paga de cada dívida em cada mês */
    paymentsByMonth: Map<string, Map<string, number>>;
    debts: { id: string; name: string; payoffMonth: string | null; interestPaid: number; totalPaid: number }[];
}

export interface SimulationOptions {
    extraMonthly?: number;
    /** Valores pontuais por mês (AAAA-MM), ex.: 13º */
    lumps?: Map<string, number>;
    /** Primeiro mês simulado; padrão: o mês atual */
    fromMonth?: string;
}

/**
 * Simulação mês a mês. Em cada mês: juros sobre o saldo → parcelas de todas
 * → o que sobra (extra + parcelas liberadas + valor pontual) vai para a dívida da vez.
 * MINIMUM paga só as parcelas, sem extra e sem repassar as liberadas.
 */
export function simulatePayoff(
    debts: SimDebt[],
    mode: SimulationMode,
    options: SimulationOptions = {},
): SimulationResult {
    const extraMonthly = options.extraMonthly ?? 0;
    const lumps = options.lumps ?? new Map<string, number>();

    const firstMonth = options.fromMonth ?? currentMonth();
    const state = debts.map((d) => ({
        ...d,
        schedule: d.schedule ? foldOverdue(d.schedule, firstMonth) : null,
        b: d.balance,
        interest: 0,
        paid: 0,
        payoffMonth: null as string | null,
    }));
    const timeline: SimulationResult['timeline'] = [];
    const paymentsByMonth = new Map<string, Map<string, number>>();

    const installmentFor = (d: (typeof state)[number], month: string) => {
        if (month < d.startMonth) return 0;
        if (d.schedule) return d.schedule.get(month) ?? 0;
        return d.installment;
    };

    let month = firstMonth;
    let lastMonth: string | null = null;

    for (let i = 0; i < MAX_MONTHS; i++) {
        const open = state.filter((d) => d.b > EPSILON);
        if (open.length === 0) break;

        // 1. Juros do mês (só depois que a dívida começa a ser paga)
        for (const d of open) {
            if (month < d.startMonth) continue;
            const interest = d.b * d.rate;
            d.b += interest;
            d.interest += interest;
        }

        // 2. Quanto há para pagar neste mês
        let pool =
            mode === 'MINIMUM'
                ? open.reduce((s, d) => s + installmentFor(d, month), 0)
                : // Parcelas de todas que já começaram, inclusive das quitadas (repasse)
                state.reduce((s, d) => s + installmentFor(d, month), 0) + extraMonthly + (lumps.get(month) ?? 0);

        const payments = new Map<string, number>();
        const pay = (d: (typeof state)[number], amount: number) => {
            if (amount <= 0) return;
            d.b -= amount;
            d.paid += amount;
            pool -= amount;
            payments.set(d.id, (payments.get(d.id) ?? 0) + amount);
        };

        // 3. Parcela de cada uma
        for (const d of open) {
            pay(d, Math.min(d.b, installmentFor(d, month), pool));
        }

        // 4. Sobra para a dívida da vez
        if (mode !== 'MINIMUM') {
            const order = state
                .filter((d) => d.b > EPSILON)
                .sort((a, b) =>
                    mode === 'AVALANCHE' ? b.rate - a.rate || a.b - b.b : a.b - b.b || b.rate - a.rate,
                );
            for (const d of order) {
                if (pool <= EPSILON) break;
                pay(d, Math.min(d.b, pool));
            }
        }

        for (const d of state) {
            if (d.b <= EPSILON && d.payoffMonth === null) {
                d.b = 0;
                d.payoffMonth = month;
            }
        }

        paymentsByMonth.set(month, payments);
        timeline.push({ month, balance: state.reduce((s, d) => s + Math.max(d.b, 0), 0) });
        lastMonth = month;
        month = shiftMonth(month, 1);
    }

    const allPaid = state.every((d) => d.b <= EPSILON);

    return {
        mode,
        payoffMonth: allPaid ? lastMonth : null,
        monthsToPayoff: allPaid ? timeline.length : null,
        totalInterest: state.reduce((s, d) => s + d.interest, 0),
        totalPaid: state.reduce((s, d) => s + d.paid, 0),
        timeline,
        paymentsByMonth,
        debts: state.map((d) => ({
            id: d.id,
            name: d.name,
            payoffMonth: d.payoffMonth,
            interestPaid: d.interest,
            totalPaid: d.paid,
        })),
    };
}

/**
 * Parcelas do cronograma que venceram antes do primeiro mês simulado e não
 * foram pagas continuam devidas: entram somadas no primeiro mês.
 */
function foldOverdue(schedule: Map<string, number>, firstMonth: string): Map<string, number> {
    const result = new Map<string, number>();
    let overdue = 0;
    for (const [month, amount] of schedule) {
        if (month < firstMonth) overdue += amount;
        else result.set(month, amount);
    }
    if (overdue > 0) result.set(firstMonth, (result.get(firstMonth) ?? 0) + overdue);
    return result;
}