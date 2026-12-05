import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DebtStatus } from '../generated/prisma/client';
import { currentMonth, formatDateOnly, shiftMonth } from '../common/month';
import { DEBT_INCLUDE, DebtsService } from './debts.service';
import type { PayoffStrategy } from './dto/payoff-plan.dto';

const MAX_MONTHS = 600; // 50 anos
const EPSILON = 0.005;

type Mode = PayoffStrategy | 'MINIMUM';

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
}

export interface SimulationResult {
    mode: Mode;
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

const round = (value: number) => Math.round(value * 100) / 100;
const money = (value: number) => round(value).toFixed(2);

@Injectable()
export class PayoffPlanService {
    constructor(
        private prisma: PrismaService,
        private debts: DebtsService,
    ) { }

    /** Dívidas ativas do usuário no formato do simulador. */
    async loadDebts(userId: string): Promise<SimDebt[]> {
        const debts = await this.prisma.debt.findMany({
            where: { userId, status: DebtStatus.ACTIVE },
            include: DEBT_INCLUDE,
        });

        return debts
            .filter((d) => d.currentBalance.gt(0))
            .map((d) => {
                const next = this.debts.nextDue(d);
                const unpaid = d.installments.filter((i) => !i.paymentId);
                const schedule = unpaid.length
                    ? unpaid.reduce((map, i) => {
                        const month = formatDateOnly(i.dueDate).slice(0, 7);
                        map.set(month, (map.get(month) ?? 0) + i.amount.toNumber());
                        return map;
                    }, new Map<string, number>())
                    : null;

                return {
                    id: d.id,
                    name: d.name,
                    rate: d.monthlyRate.toNumber(),
                    balance: d.currentBalance.toNumber(),
                    installment: d.installmentAmount.toNumber(),
                    schedule,
                    startMonth: next?.date.slice(0, 7) ?? currentMonth(),
                };
            });
    }

    /** Plano completo: estratégia escolhida, a alternativa e "só o mínimo". */
    async plan(
        userId: string,
        options: { strategy?: PayoffStrategy; extraMonthly?: number; lumpSums?: { month: string; amount: number }[] },
    ) {
        const debts = await this.loadDebts(userId);
        const strategy = options.strategy ?? 'AVALANCHE';
        const extra = options.extraMonthly ?? 0;
        const lumps = new Map<string, number>();
        for (const lump of options.lumpSums ?? []) {
            lumps.set(lump.month, (lumps.get(lump.month) ?? 0) + lump.amount);
        }

        const chosen = this.simulate(debts, strategy, extra, lumps);
        const other = this.simulate(debts, strategy === 'AVALANCHE' ? 'SNOWBALL' : 'AVALANCHE', extra, lumps);
        const minimum = this.simulate(debts, 'MINIMUM', 0, new Map());

        // Saldo que restaria pagando só o mínimo no mês em que o plano termina
        const endIndex = chosen.timeline.length - 1;
        const minimumAtPlanEnd = chosen.payoffMonth
            ? (minimum.timeline[endIndex]?.balance ?? 0)
            : null;

        return {
            startMonth: currentMonth(),
            strategy,
            extraMonthly: money(extra),
            totalBalance: money(debts.reduce((s, d) => s + d.balance, 0)),
            plan: this.toResponse(chosen, true),
            alternative: this.toResponse(other, false),
            minimumOnly: {
                ...this.toResponse(minimum, false),
                balanceWhenPlanEnds: minimumAtPlanEnd === null ? null : money(minimumAtPlanEnd),
            },
            interestSavedVsMinimum:
                minimum.payoffMonth && chosen.payoffMonth
                    ? money(minimum.totalInterest - chosen.totalInterest)
                    : null,
        };
    }

    /**
     * Simulação mês a mês. Em cada mês: juros sobre o saldo → parcelas de todas
     * → o que sobra (extra + parcelas liberadas + valor pontual) vai para a dívida da vez.
     * MINIMUM paga só as parcelas, sem extra e sem repassar as liberadas.
     */
    simulate(
        debts: SimDebt[],
        mode: Mode,
        extraMonthly = 0,
        lumps: Map<string, number> = new Map(),
    ): SimulationResult {
        const state = debts.map((d) => ({ ...d, b: d.balance, interest: 0, paid: 0, payoffMonth: null as string | null }));
        const timeline: SimulationResult['timeline'] = [];
        const paymentsByMonth = new Map<string, Map<string, number>>();

        const installmentFor = (d: (typeof state)[number], month: string) => {
            if (month < d.startMonth) return 0;
            if (d.schedule) return d.schedule.get(month) ?? 0;
            return d.installment;
        };

        let month = currentMonth();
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

    private toResponse(result: SimulationResult, withDetails: boolean) {
        const base = {
            mode: result.mode,
            payoffMonth: result.payoffMonth,
            monthsToPayoff: result.monthsToPayoff,
            totalInterest: money(result.totalInterest),
            totalPaid: money(result.totalPaid),
        };
        if (!withDetails) return base;

        return {
            ...base,
            timeline: result.timeline.map((t) => ({ month: t.month, balance: money(t.balance) })),
            debts: result.debts
                .map((d) => ({
                    ...d,
                    interestPaid: money(d.interestPaid),
                    totalPaid: money(d.totalPaid),
                }))
                // Ordem em que as dívidas terminam
                .sort((a, b) => (a.payoffMonth ?? '9999').localeCompare(b.payoffMonth ?? '9999')),
        };
    }
}