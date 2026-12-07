import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../accounts/accounts.service';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { PayoffPlanService } from '../debts/payoff-plan.service';
import { CardsService } from '../cards/cards.service';
import { AccountType, TransactionType } from '../generated/prisma/client';
import {
    currentMonth,
    formatDateOnly,
    monthRange,
    shiftMonth,
    todayDateOnly,
} from '../common/month';
import { formatMoney } from '../common/money';
import type { ForecastQueryDto } from './dto/forecast-query.dto';


type VariableBasis = 'LAST_MONTHS' | 'CURRENT_MONTH_PACE' | 'MANUAL' | 'NONE';

type OutstandingInvoice = Awaited<ReturnType<CardsService['outstandingInvoices']>>[number];

@Injectable()
export class ForecastService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private recurrences: RecurrencesService,
        private payoff: PayoffPlanService,
        private cards: CardsService,
    ) { }

    /**
     * Fluxo de caixa: quanto entra e sai das CONTAS mês a mês.
     * Cartão não entra no saldo inicial; o que sai da conta é a fatura, no mês do vencimento.
     */
    async forecast(userId: string, query: ForecastQueryDto) {
        const count = query.months ?? 6;
        const start = currentMonth();
        const months = Array.from({ length: count }, (_, i) => shiftMonth(start, i));
        const end = shiftMonth(start, count);
        const debtExtra = query.debtExtra ?? 0;
        const strategy = query.strategy ?? 'AVALANCHE';

        const [accounts, variable, recurrenceMonths, planned, simDebts, invoices, warnings] = await Promise.all([
            this.accounts.findAll(userId),
            this.variableSpending(userId, start),
            this.recurrences.findForMonths(userId, months),
            this.plannedByMonth(userId, start, end),
            this.payoff.loadDebts(userId),
            this.cards.outstandingInvoices(userId),
            this.warnings(userId),
        ]);

        const startingBalance = accounts
            .filter((a) => a.type !== AccountType.CREDIT_CARD)
            .reduce((sum, a) => sum + Number(a.balance), 0);

        // Faturas por mês de vencimento; fechadas/vencidas de antes entram no mês atual
        const invoicesByMonth = new Map<string, OutstandingInvoice[]>();
        for (const invoice of invoices) {
            const month = invoice.month < start ? start : invoice.month;
            if (month >= end) continue;
            const list = invoicesByMonth.get(month) ?? [];
            list.push(invoice);
            invoicesByMonth.set(month, list);
        }
        for (const invoice of invoices.filter((i) => i.status === 'OVERDUE')) {
            const [, m, d] = invoice.dueDate.split('-');
            warnings.push(
                `A fatura do ${invoice.cardName} venceu em ${d}/${m} e ainda falta pagar R$ ${formatMoney(invoice.remaining).replace('.', ',')}. Ela entra no mês atual.`,
            );
        }

        const basis: VariableBasis =
            query.variableMonthly !== undefined ? 'MANUAL' : variable.basis;
        const variableMonthly = query.variableMonthly ?? variable.estimate;

        // Parcelas das dívidas pelo mesmo simulador do plano de quitação
        const simulation = this.payoff.simulate(
            simDebts,
            debtExtra > 0 ? strategy : 'MINIMUM',
            debtExtra,
        );

        let balance = startingBalance;
        const items = months.map((month, index) => {
            let fixedIncome = 0;
            let fixedExpense = 0;
            for (const r of recurrenceMonths.get(month) ?? []) {
                // Já pago/recebido não entra: já está no saldo (ou, no cartão, na fatura)
                if (!r.occurrence.applies || r.occurrence.transaction) continue;
                const value = Number(r.expectedAmount);
                if (r.type === TransactionType.INCOME) fixedIncome += value;
                else fixedExpense += value;
            }

            const plan = planned.get(month) ?? { income: 0, expense: 0, items: [] as { description: string; type: TransactionType; amount: number; date: string }[] };

            const debtPayments = [...(simulation.paymentsByMonth.get(month)?.values() ?? [])].reduce(
                (sum, v) => sum + v,
                0,
            );

            const monthInvoices = invoicesByMonth.get(month) ?? [];
            const cardInvoices = monthInvoices.reduce((sum, i) => sum + i.remaining, 0);

            const variableExpense =
                index === 0 ? Math.max(0, variableMonthly - variable.spentThisMonth) : variableMonthly;

            const income = fixedIncome + plan.income;
            const expense = fixedExpense + plan.expense + debtPayments + cardInvoices + variableExpense;
            const net = income - expense;
            balance += net;

            return {
                month,
                income: formatMoney(income),
                fixedIncome: formatMoney(fixedIncome),
                plannedIncome: formatMoney(plan.income),
                expense: formatMoney(expense),
                fixedExpense: formatMoney(fixedExpense),
                plannedExpense: formatMoney(plan.expense),
                debtPayments: formatMoney(debtPayments),
                cardInvoices: formatMoney(cardInvoices),
                variableExpense: formatMoney(variableExpense),
                net: formatMoney(net),
                endBalance: formatMoney(balance),
                planned: plan.items.map((p) => ({ ...p, amount: formatMoney(p.amount) })),
                invoices: monthInvoices.map((i) => ({
                    cardId: i.cardId,
                    cardName: i.cardName,
                    invoiceMonth: i.month,
                    dueDate: i.dueDate,
                    status: i.status,
                    amount: formatMoney(i.remaining),
                })),
            };
        });

        const lowest = items.reduce((min, item) =>
            Number(item.endBalance) < Number(min.endBalance) ? item : min,
        );

        return {
            startMonth: start,
            months: count,
            startingBalance: formatMoney(startingBalance),
            endBalance: items.at(-1)!.endBalance,
            lowest: { month: lowest.month, balance: lowest.endBalance },
            firstNegativeMonth: items.find((i) => Number(i.endBalance) < 0)?.month ?? null,
            assumptions: {
                variableMonthly: formatMoney(variableMonthly),
                variableBasis: basis,
                variableBasisMonths: variable.basisMonths,
                variableSpentThisMonth: formatMoney(variable.spentThisMonth),
                debtExtra: formatMoney(debtExtra),
                strategy: debtExtra > 0 ? strategy : null,
                debtsFreeMonth: simulation.payoffMonth,
            },
            warnings,
            items,
        };
    }

    /**
     * Gasto do dia a dia: saídas pagas que não são conta fixa, pagamento de dívida
     * nem parcela de compra parcelada (essas já entram pelas faturas).
     * Média dos últimos 3 meses completos que têm algum gasto; sem histórico,
     * projeta o ritmo do mês atual.
     */
    private async variableSpending(userId: string, start: string) {
        const from = monthRange(shiftMonth(start, -3)).start;
        const to = monthRange(start).end;

        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                type: TransactionType.EXPENSE,
                paid: true,
                recurrenceId: null,
                installmentGroupId: null,
                debtPayment: { is: null },
                date: { gte: from, lt: to },
            },
            select: { amount: true, date: true },
        });

        const byMonth = new Map<string, number>();
        for (const row of rows) {
            const month = formatDateOnly(row.date).slice(0, 7);
            byMonth.set(month, (byMonth.get(month) ?? 0) + row.amount.toNumber());
        }

        const spentThisMonth = byMonth.get(start) ?? 0;
        const previous = [1, 2, 3]
            .map((i) => byMonth.get(shiftMonth(start, -i)))
            .filter((v): v is number => v !== undefined);

        if (previous.length > 0) {
            return {
                estimate: previous.reduce((s, v) => s + v, 0) / previous.length,
                basis: 'LAST_MONTHS' as VariableBasis,
                basisMonths: previous.length,
                spentThisMonth,
            };
        }

        if (spentThisMonth > 0) {
            const today = todayDateOnly();
            const day = Number(today.slice(8, 10));
            const [y, m] = start.split('-').map(Number);
            const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
            return {
                // Ritmo até hoje projetado para o mês inteiro (mínimo: o já gasto)
                estimate: Math.max(spentThisMonth, (spentThisMonth / Math.max(day, 1)) * daysInMonth),
                basis: 'CURRENT_MONTH_PACE' as VariableBasis,
                basisMonths: 0,
                spentThisMonth,
            };
        }

        return { estimate: 0, basis: 'NONE' as VariableBasis, basisMonths: 0, spentThisMonth };
    }

    /** Lançamentos previstos (não pagos e fora de conta fixa); atrasados entram no mês atual. */
    private async plannedByMonth(userId: string, start: string, end: string) {
        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                paid: false,
                recurrenceId: null,
                type: { in: [TransactionType.INCOME, TransactionType.EXPENSE] },
                date: { lt: monthRange(end).start },
            },
            select: { description: true, type: true, amount: true, date: true },
            orderBy: { date: 'asc' },
        });

        const result = new Map<
            string,
            { income: number; expense: number; items: { description: string; type: TransactionType; amount: number; date: string }[] }
        >();

        for (const row of rows) {
            const date = formatDateOnly(row.date);
            const month = date.slice(0, 7) < start ? start : date.slice(0, 7);
            const bucket = result.get(month) ?? { income: 0, expense: 0, items: [] };
            const amount = row.amount.toNumber();
            if (row.type === TransactionType.INCOME) bucket.income += amount;
            else bucket.expense += amount;
            bucket.items.push({ description: row.description, type: row.type, amount, date });
            result.set(month, bucket);
        }

        return result;
    }

    /** Situações que podem distorcer a previsão. */
    private async warnings(userId: string) {
        const warnings: string[] = [];

        const debtLikeRecurrences = await this.prisma.recurrence.findMany({
            where: { userId, active: true, category: { name: 'Dívidas' } },
            select: { description: true },
        });
        if (debtLikeRecurrences.length > 0) {
            warnings.push(
                `Contas fixas na categoria "Dívidas" (${debtLikeRecurrences
                    .map((r) => r.description)
                    .join(', ')}): se a mesma parcela também está cadastrada em Dívidas, ela é contada duas vezes.`,
            );
        }

        return warnings;
    }
}