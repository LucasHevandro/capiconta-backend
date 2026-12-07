import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CategoriesService } from '../categories/categories.service';
import { RecurrencesService } from '../recurrences/recurrences.service';
import {
    BudgetKind,
    CategoryKind,
    TransactionType,
    type Budget,
} from '../generated/prisma/client';
import {
    MONTH_REGEX,
    currentMonth,
    formatDateOnly,
    monthRange,
    shiftMonth,
    todayDateOnly,
} from '../common/month';
import { formatMoney } from '../common/money';
import { SetBudgetDto } from './dto/set-budget.dto';

const EPSILON = 0.005;

export type BudgetStatus = 'OK' | 'WARNING' | 'OVER';

interface CategoryActivity {
    spent: number;
    /** Gasto que não acompanha o ritmo do mês: conta fixa, parcela, dívida */
    spentFixed: number;
    /** Previstos não pagos + contas fixas ainda pendentes no mês */
    committed: number;
}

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
        const [y, m] = month.split('-').map(Number);
        const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const day = Number(today.slice(8, 10));
        const daysLeft = isCurrent ? daysInMonth - day + 1 : month > thisMonth ? daysInMonth : 0;

        const items: ReturnType<BudgetsService['item']>[] = [];
        const unbudgeted: { category: (typeof categories)[number]; spent: string; committed: string }[] = [];

        for (const category of categories) {
            const resolved = this.resolve(budgets, category.id, month);
            const act = activity.get(category.id) ?? { spent: 0, spentFixed: 0, committed: 0 };

            if (resolved.amount === null) {
                if (act.spent > EPSILON || act.committed > EPSILON) {
                    unbudgeted.push({ category, spent: formatMoney(act.spent), committed: formatMoney(act.committed) });
                }
                continue;
            }
            items.push(this.item(category, resolved, act, { isCurrent, day, daysInMonth }));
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
            daysInMonth,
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

    // ─── Helpers ────────────────────────────────────────────────────────────
    /** Ajuste do mês, senão o último padrão que começou até este mês. */
    private resolve(budgets: Budget[], categoryId: string, month: string) {
        const own = budgets.filter((b) => b.categoryId === categoryId);
        const override = own.find((b) => b.kind === BudgetKind.MONTH && b.month === month);
        const defaults = own.filter((b) => b.kind === BudgetKind.DEFAULT); // já em ordem de mês
        const current = defaults.at(-1);
        const defaultAmount = current?.amount ? current.amount.toNumber() : null;

        if (override) {
            return {
                amount: override.amount ? override.amount.toNumber() : null,
                source: 'MONTH' as const,
                defaultAmount,
                defaultSince: current?.month ?? null,
            };
        }
        return {
            amount: defaultAmount,
            source: 'DEFAULT' as const,
            defaultAmount,
            defaultSince: current?.month ?? null,
        };
    }

    private item(
        category: { id: string; name: string; color: string | null; archived: boolean },
        resolved: ReturnType<BudgetsService['resolve']>,
        act: CategoryActivity,
        time: { isCurrent: boolean; day: number; daysInMonth: number },
    ) {
        const amount = resolved.amount ?? 0;
        const used = act.spent + act.committed;
        const percent = amount > 0 ? Math.round((act.spent / amount) * 100) : act.spent > EPSILON ? 100 : 0;

        let status: BudgetStatus = 'OK';
        if (act.spent > amount + EPSILON) status = 'OVER';
        else if (used > amount + EPSILON || (amount > 0 && used >= amount * 0.8)) status = 'WARNING';

        // Projeção só no mês atual: o dia a dia segue o ritmo; fixas e previstos entram cheios
        let projected: string | null = null;
        if (time.isCurrent) {
            const variable = act.spent - act.spentFixed;
            const pace = (variable / Math.max(time.day, 1)) * time.daysInMonth;
            projected = formatMoney(act.spentFixed + act.committed + Math.max(variable, pace));
        }

        return {
            category,
            amount: formatMoney(amount),
            source: resolved.source,
            defaultAmount: resolved.defaultAmount === null ? null : formatMoney(resolved.defaultAmount),
            defaultSince: resolved.defaultSince,
            spent: formatMoney(act.spent),
            committed: formatMoney(act.committed),
            remaining: formatMoney(amount - used),
            percent,
            status,
            projected,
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