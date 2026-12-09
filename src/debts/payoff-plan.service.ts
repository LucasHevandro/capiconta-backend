import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DebtStatus } from '../generated/prisma/client';
import { currentMonth, formatDateOnly } from '../common/month';
import { formatMoney } from '../common/money';
import { DEBT_INCLUDE, DebtsService } from './debts.service';
import type { PayoffStrategy } from './dto/payoff-plan.dto';
import {
    simulatePayoff,
    type SimDebt,
    type SimulationMode,
    type SimulationResult,
} from './payoff-simulation';

export type { SimDebt, SimulationResult } from './payoff-simulation';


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
                    payroll: this.debts.payrollOf(d) !== null,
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
            extraMonthly: formatMoney(extra),
            totalBalance: formatMoney(debts.reduce((s, d) => s + d.balance, 0)),
            plan: this.toResponse(chosen, true),
            alternative: this.toResponse(other, false),
            minimumOnly: {
                ...this.toResponse(minimum, false),
                balanceWhenPlanEnds: minimumAtPlanEnd === null ? null : formatMoney(minimumAtPlanEnd),
            },
            interestSavedVsMinimum:
                minimum.payoffMonth && chosen.payoffMonth
                    ? formatMoney(minimum.totalInterest - chosen.totalInterest)
                    : null,
        };
    }

    /** Ver `simulatePayoff`: mantido aqui porque a previsão chama pelo service. */
    simulate(
        debts: SimDebt[],
        mode: SimulationMode,
        extraMonthly = 0,
        lumps: Map<string, number> = new Map(),
    ): SimulationResult {
        return simulatePayoff(debts, mode, { extraMonthly, lumps });
    }

    private toResponse(result: SimulationResult, withDetails: boolean) {
        const base = {
            mode: result.mode,
            payoffMonth: result.payoffMonth,
            monthsToPayoff: result.monthsToPayoff,
            totalInterest: formatMoney(result.totalInterest),
            totalPaid: formatMoney(result.totalPaid),
        };
        if (!withDetails) return base;

        return {
            ...base,
            timeline: result.timeline.map((t) => ({ month: t.month, balance: formatMoney(t.balance) })),
            debts: result.debts
                .map((d) => ({
                    ...d,
                    interestPaid: formatMoney(d.interestPaid),
                    totalPaid: formatMoney(d.totalPaid),
                }))
                // Ordem em que as dívidas terminam
                .sort((a, b) => (a.payoffMonth ?? '9999').localeCompare(b.payoffMonth ?? '9999')),
        };
    }
}