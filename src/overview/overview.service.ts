import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RecurrencesService } from '../recurrences/recurrences.service';
import { CardsService } from '../cards/cards.service';
import { DEBT_INCLUDE, DebtsService } from '../debts/debts.service';
import { DebtStatus, TransactionType } from '../generated/prisma/client';
import {
    currentMonth,
    formatDateOnly,
    monthRange,
    shiftMonth,
    toDateOnly,
    todayDateOnly,
} from '../common/month';
import { formatMoney } from '../common/money';


export type UpcomingKind = 'RECURRENCE' | 'INVOICE' | 'DEBT' | 'PLANNED';

interface Upcoming {
    kind: UpcomingKind;
    /** id da conta fixa, cartão, dívida ou lançamento (para abrir a tela certa) */
    refId: string;
    /** Mês de referência (conta fixa / fatura) */
    month: string | null;
    description: string;
    type: 'INCOME' | 'EXPENSE';
    amount: number;
    date: string;
}

const TOP_CATEGORIES = 6;

function addDays(date: string, days: number) {
    const d = toDateOnly(date);
    d.setUTCDate(d.getUTCDate() + days);
    return formatDateOnly(d);
}

@Injectable()
export class OverviewService {
    constructor(
        private prisma: PrismaService,
        private recurrences: RecurrencesService,
        private cards: CardsService,
        private debts: DebtsService,
    ) { }

    async overview(userId: string, days = 15) {
        const today = todayDateOnly();
        const horizon = addDays(today, days);
        const month = currentMonth();

        const [upcoming, spending] = await Promise.all([
            this.upcoming(userId, today, horizon, month),
            this.spending(userId, month),
        ]);

        const items = upcoming
            .sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount)
            .map((u) => ({ ...u, amount: formatMoney(u.amount), overdue: u.date < today }));

        return {
            today,
            horizonDays: days,
            upcoming: {
                totalExpense: formatMoney(upcoming.filter((u) => u.type === 'EXPENSE').reduce((s, u) => s + u.amount, 0)),
                totalIncome: formatMoney(upcoming.filter((u) => u.type === 'INCOME').reduce((s, u) => s + u.amount, 0)),
                overdueCount: items.filter((i) => i.overdue).length,
                items,
            },
            spending,
        };
    }

    /** O que vence até o horizonte (e o que já venceu e não foi pago). Usado também pelos lembretes. */
    async upcoming(userId: string, today: string, horizon: string, month: string): Promise<Upcoming[]> {
        const [recThis, recNext, invoices, debts, planned] = await Promise.all([
            this.recurrences.findAll(userId, month),
            this.recurrences.findAll(userId, shiftMonth(month, 1)),
            this.cards.outstandingInvoices(userId),
            this.prisma.debt.findMany({ where: { userId, status: DebtStatus.ACTIVE }, include: DEBT_INCLUDE }),
            this.prisma.transaction.findMany({
                where: {
                    userId,
                    paid: false,
                    recurrenceId: null,
                    type: { in: [TransactionType.INCOME, TransactionType.EXPENSE] },
                    date: { lte: toDateOnly(horizon) },
                },
                select: { id: true, description: true, type: true, amount: true, date: true },
            }),
        ]);

        const result: Upcoming[] = [];

        for (const r of [...recThis.items, ...recNext.items]) {
            if (r.type === TransactionType.TRANSFER) continue;
            if (!r.occurrence.applies || r.occurrence.transaction) continue;
            if (r.occurrence.dueDate > horizon) continue;
            result.push({
                kind: 'RECURRENCE',
                refId: r.id,
                month: r.occurrence.month,
                description: r.description,
                type: r.type === TransactionType.INCOME ? 'INCOME' : 'EXPENSE',
                amount: Number(r.expectedAmount),
                date: r.occurrence.dueDate,
            });
        }

        for (const invoice of invoices) {
            if (invoice.dueDate > horizon) continue;
            result.push({
                kind: 'INVOICE',
                refId: invoice.cardId,
                month: invoice.month,
                description: `Fatura ${invoice.cardName}`,
                type: 'EXPENSE',
                amount: invoice.remaining,
                date: invoice.dueDate,
            });
        }

        for (const debt of debts) {
            // Consignado: a parcela já sai do salário (entra no líquido esperado)
            if (this.debts.payrollOf(debt)) continue;
            const next = this.debts.nextDue(debt);
            if (!next || next.date > horizon) continue;
            result.push({
                kind: 'DEBT',
                refId: debt.id,
                month: null,
                description: next.number ? `${debt.name} · parcela ${next.number}` : debt.name,
                type: 'EXPENSE',
                amount: Number(next.amount),
                date: next.date,
            });
        }

        for (const t of planned) {
            result.push({
                kind: 'PLANNED',
                refId: t.id,
                month: null,
                description: t.description,
                type: t.type === TransactionType.INCOME ? 'INCOME' : 'EXPENSE',
                amount: t.amount.toNumber(),
                date: formatDateOnly(t.date),
            });
        }

        return result;
    }

    /** Gasto pago do mês por categoria; as menores viram "Outras". */
    private async spending(userId: string, month: string) {
        const { start, end } = monthRange(month);
        const rows = await this.prisma.transaction.groupBy({
            by: ['categoryId'],
            where: { userId, type: TransactionType.EXPENSE, paid: true, date: { gte: start, lt: end } },
            _sum: { amount: true },
        });

        const categories = await this.prisma.category.findMany({
            where: { userId, id: { in: rows.map((r) => r.categoryId).filter((id): id is string => !!id) } },
            select: { id: true, name: true, color: true },
        });
        const byId = new Map(categories.map((c) => [c.id, c]));

        const all = rows
            .map((r) => ({
                category: r.categoryId ? (byId.get(r.categoryId) ?? null) : null,
                amount: r._sum.amount?.toNumber() ?? 0,
            }))
            .filter((r) => r.amount > 0)
            .sort((a, b) => b.amount - a.amount);

        const total = all.reduce((s, r) => s + r.amount, 0);
        const top = all.slice(0, TOP_CATEGORIES);
        const others = all.slice(TOP_CATEGORIES).reduce((s, r) => s + r.amount, 0);

        const items = [
            ...top,
            ...(others > 0 ? [{ category: null, amount: others, others: true }] : []),
        ].map((r) => ({
            category: r.category,
            others: 'others' in r,
            amount: formatMoney(r.amount),
            percent: total > 0 ? Math.round((r.amount / total) * 100) : 0,
        }));

        return { month, total: formatMoney(total), items };
    }
}