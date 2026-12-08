import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CategoriesService } from '../categories/categories.service';
import { RecurrencesService } from '../recurrences/recurrences.service';
import {
    BudgetKind,
    CategoryKind,
    TransactionType,
} from '../generated/prisma/client';
import {
    MONTH_REGEX,
    currentMonth,
    formatDateOnly,
    monthRange,
    daysInMonth,
    shiftMonth,
    todayDateOnly,
} from '../common/month';
import { formatMoney } from '../common/money';
import { SetBudgetDto } from './dto/set-budget.dto';
import { budgetLine, resolveBudget, type CategoryActivity } from './budget-rules';

const EPSILON = 0.005;

export type { BudgetStatus } from './budget-rules';

@Injectable()
export class BudgetsService {
    constructor(
        private prisma: PrismaService,
        private categories: CategoriesService,
        private recurrences: RecurrencesService,
    ) { }

    // ─── Resumo do mês ──────────────────────────────────────────────────────
    async summary(userId: string, monthParam?: string) {
        const { month } = monthRange(monthParam);

        const [categories, budgets, activity] = await Promise.all([
            this.prisma.category.findMany({
                where: { userId, kind: CategoryKind.EXPENSE },
                select: { id: true, name: true, color: true, archived: true },
                orderBy: { name: 'asc' },
            }),
            this.prisma.budget.findMany({
                where: { userId, month: { lte: month } },
                orderBy: { month: 'asc' },
            }),
            this.activity(userId, month),
        ]);

        const today = todayDateOnly();
        const thisMonth = currentMonth();
        const isCurrent = month === thisMonth;
        const days = daysInMonth(month);
        const day = Number(today.slice(8, 10));
        const daysLeft = isCurrent ? days - day + 1 : month > thisMonth ? days : 0;

        const items: ReturnType<BudgetsService['item']>[] = [];
        const unbudgeted: { category: (typeof categories)[number]; spent: string; committed: string }[] = [];

        for (const category of categories) {
            const resolved = resolveBudget(budgets, category.id, month);
            const act = activity.get(category.id) ?? { spent: 0, spentFixed: 0, committed: 0 };

            if (resolved.amount === null) {
                if (act.spent > EPSILON || act.committed > EPSILON) {
                    unbudgeted.push({ category, spent: formatMoney(act.spent), committed: formatMoney(act.committed) });
                }
                continue;
            }
            items.push(this.item(category, resolved, act, { isCurrent, day, daysInMonth: days }));
        }

        // Mais perto de estourar primeiro
        items.sort((a, b) => b.percent - a.percent);

        const budgeted = items.reduce((s, i) => s + Number(i.amount), 0);
        const spent = items.reduce((s, i) => s + Number(i.spent), 0);
        const committed = items.reduce((s, i) => s + Number(i.committed), 0);
        const remaining = budgeted - spent - committed;

        return {
            month,
            isCurrent,
            daysInMonth: days,
            daysLeft,
            totals: {
                budgeted: formatMoney(budgeted),
                spent: formatMoney(spent),
                committed: formatMoney(committed),
                remaining: formatMoney(remaining),
                /** Quanto dá para gastar por dia até o fim do mês (mês atual ou futuro) */
                dailyAllowance: daysLeft > 0 ? formatMoney(Math.max(0, remaining) / daysLeft) : null,
                spentOutsideBudget: formatMoney(unbudgeted.reduce((s, u) => s + Number(u.spent), 0)),
            },
            items,
            unbudgeted,
        };
    }

    /** Média dos últimos 3 meses completos por categoria de saída: ponto de partida do limite. */
    async suggestions(userId: string, monthParam?: string) {
        const { month } = monthRange(monthParam);
        const from = monthRange(shiftMonth(month, -3)).start;
        const to = monthRange(month).start;

        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                type: TransactionType.EXPENSE,
                paid: true,
                categoryId: { not: null },
                date: { gte: from, lt: to },
            },
            select: { categoryId: true, amount: true, date: true },
        });

        const monthsWithData = new Set(rows.map((r) => formatDateOnly(r.date).slice(0, 7)));
        const divisor = Math.max(1, monthsWithData.size);
        const lastMonth = shiftMonth(month, -1);

        const byCategory = new Map<string, { total: number; last: number }>();
        for (const row of rows) {
            const current = byCategory.get(row.categoryId!) ?? { total: 0, last: 0 };
            const value = row.amount.toNumber();
            current.total += value;
            if (formatDateOnly(row.date).startsWith(lastMonth)) current.last += value;
            byCategory.set(row.categoryId!, current);
        }

        return {
            month,
            basisMonths: monthsWithData.size,
            items: [...byCategory.entries()].map(([categoryId, v]) => ({
                categoryId,
                average: formatMoney(v.total / divisor),
                lastMonth: formatMoney(v.last),
            })),
        };
    }

    // ─── Definir / ajustar ──────────────────────────────────────────────────
    async set(userId: string, categoryId: string, dto: SetBudgetDto) {
        const category = await this.categories.findOwned(userId, categoryId);
        if (category.kind !== CategoryKind.EXPENSE) {
            throw new BadRequestException('Orçamento é só para categorias de saída.');
        }

        const month = dto.month ?? currentMonth();
        const kind = dto.scope === 'month' ? BudgetKind.MONTH : BudgetKind.DEFAULT;

        await this.prisma.$transaction([
            this.prisma.budget.upsert({
                where: { categoryId_kind_month: { categoryId, kind, month } },
                create: { userId, categoryId, kind, month, amount: dto.amount },
                update: { amount: dto.amount },
            }),
            // Mudou o padrão a partir deste mês: um ajuste do mesmo mês deixaria de fazer sentido
            ...(kind === BudgetKind.DEFAULT
                ? [this.prisma.budget.deleteMany({ where: { userId, categoryId, kind: BudgetKind.MONTH, month } })]
                : []),
        ]);

        return this.summary(userId, month);
    }

    /** Remove o ajuste do mês: volta a valer o padrão. */
    async removeOverride(userId: string, categoryId: string, month: string) {
        if (!MONTH_REGEX.test(month)) {
            throw new BadRequestException('month deve estar no formato AAAA-MM');
        }
        await this.categories.findOwned(userId, categoryId);
        await this.prisma.budget.deleteMany({
            where: { userId, categoryId, kind: BudgetKind.MONTH, month },
        });
        return this.summary(userId, month);
    }


    private item(
        category: { id: string; name: string; color: string | null; archived: boolean },
        resolved: ReturnType<typeof resolveBudget>,
        act: CategoryActivity,
        time: { isCurrent: boolean; day: number; daysInMonth: number },
    ) {
        const amount = resolved.amount ?? 0;
        const line = budgetLine(amount, act, time);

        return {
            category,
            amount: formatMoney(amount),
            source: resolved.source,
            defaultAmount: resolved.defaultAmount === null ? null : formatMoney(resolved.defaultAmount),
            defaultSince: resolved.defaultSince,
            spent: formatMoney(act.spent),
            committed: formatMoney(act.committed),
            remaining: formatMoney(line.remaining),
            percent: line.percent,
            status: line.status,
            projected: line.projected === null ? null : formatMoney(line.projected),
        };
    }

    /** Gasto e comprometido por categoria no mês (pela data do lançamento). */
    private async activity(userId: string, month: string) {
        const { start, end } = monthRange(month);
        const [rows, recurrences] = await Promise.all([
            this.prisma.transaction.findMany({
                where: {
                    userId,
                    type: TransactionType.EXPENSE,
                    categoryId: { not: null },
                    date: { gte: start, lt: end },
                },
                select: {
                    categoryId: true,
                    amount: true,
                    paid: true,
                    recurrenceId: true,
                    installmentGroupId: true,
                    debtPayment: { select: { id: true } },
                },
            }),
            this.recurrences.findAll(userId, month),
        ]);

        const result = new Map<string, CategoryActivity>();
        const get = (id: string) => {
            const current = result.get(id) ?? { spent: 0, spentFixed: 0, committed: 0 };
            result.set(id, current);
            return current;
        };

        for (const row of rows) {
            const act = get(row.categoryId!);
            const value = row.amount.toNumber();
            if (!row.paid) {
                act.committed += value;
                continue;
            }
            act.spent += value;
            if (row.recurrenceId || row.installmentGroupId || row.debtPayment) act.spentFixed += value;
        }

        // Contas fixas de saída que ainda vão acontecer neste mês
        for (const r of recurrences.items) {
            if (r.type !== TransactionType.EXPENSE || !r.category) continue;
            if (!r.occurrence.applies || r.occurrence.transaction) continue;
            get(r.category.id).committed += Number(r.expectedAmount);
        }

        return result;
    }
}