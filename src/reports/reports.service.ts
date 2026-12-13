import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { currentMonth } from '../common/month';
import { formatMoney } from '../common/money';
import { monthEnd, monthlyTotals, monthsEndingAt, netWorthSeries, payslipLineTax, type ReportTx } from './reports';

const toDay = (d: Date) => d.toISOString().slice(0, 10);

/** Relatórios: mês a mês, patrimônio e resumo do ano (com o que serve para a declaração do IR). */
@Injectable()
export class ReportsService {
    constructor(private prisma: PrismaService) { }

    /** Entradas, saídas e gasto por categoria nos últimos meses (só o que já foi pago), até `last`. */
    async monthly(userId: string, count = 12, last = currentMonth()) {
        const months = monthsEndingAt(last, count);
        const txs = await this.paidTransactions(userId, `${months[0]}-01`, monthEnd(months[months.length - 1]));
        const totals = monthlyTotals(txs, months);
        const categories = await this.categoryMap(userId, totals.categories.map((c) => c.categoryId));

        return {
            months,
            income: totals.income.map(formatMoney),
            expense: totals.expense.map(formatMoney),
            categories: totals.categories.map((c) => ({
                category: c.categoryId ? (categories.get(c.categoryId) ?? null) : null,
                values: c.values.map(formatMoney),
                total: formatMoney(c.total),
            })),
        };
    }

    /** Patrimônio no fim de cada mês: contas, faturas em aberto e investimentos. */
    async netWorth(userId: string, count = 12) {
        const months = monthsEndingAt(currentMonth(), count);
        const end = monthEnd(months[months.length - 1]);
        const [accounts, txs, snapshots] = await Promise.all([
            this.prisma.account.findMany({ where: { userId }, select: { id: true, type: true, initialBalance: true } }),
            this.paidTransactions(userId, null, end),
            this.prisma.portfolioSnapshot.findMany({
                where: { userId, date: { lte: new Date(`${end}T00:00:00Z`) } },
                select: { date: true, value: true },
            }),
        ]);

        const points = netWorthSeries(
            accounts.map((a) => ({ id: a.id, type: a.type, initialBalance: a.initialBalance.toNumber() })),
            txs,
            snapshots.map((s) => ({ date: toDay(s.date), value: s.value.toNumber() })),
            months,
        );
        return {
            points: points.map((p) => ({
                month: p.month,
                cash: formatMoney(p.cash),
                cards: formatMoney(p.cards),
                investments: formatMoney(p.investments),
                total: formatMoney(p.total),
            })),
        };
    }

    /**
     * O ano inteiro: entradas e saídas por categoria, holerites (bruto, INSS e IRRF retidos)
     * e proventos de investimentos. Ajuda a conferir a declaração do IR; não a substitui.
     */
    async year(userId: string, year = Number(currentMonth().slice(0, 4))) {
        const start = new Date(`${year}-01-01T00:00:00Z`);
        const end = new Date(`${year + 1}-01-01T00:00:00Z`);

        const [txs, payslips, incomes] = await Promise.all([
            this.paidTransactions(userId, `${year}-01-01`, `${year}-12-31`),
            this.prisma.transaction.findMany({
                where: { userId, paid: true, date: { gte: start, lt: end }, payslipLines: { some: {} } },
                select: {
                    amount: true,
                    payslipLines: { select: { kind: true, name: true, amount: true, recurrenceItem: { select: { mode: true } } } },
                },
            }),
            this.prisma.investmentIncome.findMany({
                where: { investment: { userId }, date: { gte: start, lt: end } },
                select: { kind: true, amount: true },
            }),
        ]);

        const byCategory = (type: 'INCOME' | 'EXPENSE') => {
            const sums = new Map<string | null, number>();
            for (const t of txs) if (t.type === type) sums.set(t.categoryId, (sums.get(t.categoryId) ?? 0) + t.amount);
            return [...sums.entries()].sort((a, b) => b[1] - a[1]);
        };
        const incomeRows = byCategory('INCOME');
        const expenseRows = byCategory('EXPENSE');
        const categories = await this.categoryMap(userId, [...incomeRows, ...expenseRows].map(([id]) => id));
        const rows = (list: [string | null, number][]) =>
            list.map(([id, amount]) => ({ category: id ? (categories.get(id) ?? null) : null, amount: formatMoney(amount) }));

        let gross = 0;
        let inss = 0;
        let irrf = 0;
        let net = 0;
        for (const p of payslips) {
            net += p.amount.toNumber();
            for (const line of p.payslipLines) {
                const value = line.amount.toNumber();
                if (line.kind === 'EARNING') gross += value;
                const tax = line.kind === 'DEDUCTION' ? payslipLineTax(line.recurrenceItem?.mode ?? null, line.name) : null;
                if (tax === 'INSS') inss += value;
                if (tax === 'IRRF') irrf += value;
            }
        }

        const incomeByKind = { DIVIDEND: 0, JCP: 0, REIT_INCOME: 0 };
        for (const i of incomes) incomeByKind[i.kind] += i.amount.toNumber();

        const sum = (list: [string | null, number][]) => list.reduce((s, [, v]) => s + v, 0);
        return {
            year,
            income: formatMoney(sum(incomeRows)),
            expense: formatMoney(sum(expenseRows)),
            incomeByCategory: rows(incomeRows),
            expenseByCategory: rows(expenseRows),
            payslip: {
                count: payslips.length,
                gross: formatMoney(gross),
                inss: formatMoney(inss),
                irrf: formatMoney(irrf),
                net: formatMoney(net),
            },
            investmentIncome: {
                dividends: formatMoney(incomeByKind.DIVIDEND),
                jcp: formatMoney(incomeByKind.JCP),
                reits: formatMoney(incomeByKind.REIT_INCOME),
                total: formatMoney(incomeByKind.DIVIDEND + incomeByKind.JCP + incomeByKind.REIT_INCOME),
            },
        };
    }

    /** Lançamentos pagos no período (from null = desde o começo), no formato das contas puras. */
    private async paidTransactions(userId: string, from: string | null, to: string): Promise<ReportTx[]> {
        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                paid: true,
                date: { ...(from && { gte: new Date(`${from}T00:00:00Z`) }), lte: new Date(`${to}T00:00:00Z`) },
            },
            select: { type: true, amount: true, date: true, categoryId: true, accountId: true, destinationAccountId: true },
        });
        return rows.map((r) => ({
            type: r.type,
            amount: r.amount.toNumber(),
            date: toDay(r.date),
            categoryId: r.categoryId,
            accountId: r.accountId,
            destinationAccountId: r.destinationAccountId,
        }));
    }

    private async categoryMap(userId: string, ids: (string | null)[]) {
        const wanted = ids.filter((id): id is string => !!id);
        const rows = await this.prisma.category.findMany({
            where: { userId, id: { in: wanted } },
            select: { id: true, name: true, color: true },
        });
        return new Map(rows.map((c) => [c.id, c]));
    }
}