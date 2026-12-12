import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
    AccountType,
    CategoryKind,
    InvestmentIncomeKind,
    InvestmentKind,
    Prisma,
    TransactionType,
} from '../generated/prisma/client';
import { currentMonth, formatDateOnly, monthRange, shiftMonth, toDateOnly, todayDateOnly } from '../common/month';
import { formatMoney } from '../common/money';
import { AccountsService } from '../accounts/accounts.service';
import { InvestmentsService } from './investments.service';
import { allocation, incomesByMonth } from './incomes-summary';
import { CreateIncomeDto } from './dto/create-income.dto';
import { UpdateTargetsDto } from './dto/update-targets.dto';
import { classAllocation, PortfolioClassName, targetsError } from './portfolio-classes';

const INCOME_CATEGORY = { name: 'Investimentos', kind: CategoryKind.INCOME, color: '#0F8F7A' };

const KIND_ORDER = [
    InvestmentKind.FIXED_INCOME,
    InvestmentKind.STOCK,
    InvestmentKind.REIT,
    InvestmentKind.ETF,
    InvestmentKind.CRYPTO,
] as const;

const INCOME_LABEL: Record<InvestmentIncomeKind, string> = {
    DIVIDEND: 'Dividendo',
    JCP: 'JCP',
    REIT_INCOME: 'Rendimento',
};

/** Que tipo de provento cada ativo paga. */
const ALLOWED_INCOMES: Partial<Record<InvestmentKind, InvestmentIncomeKind[]>> = {
    STOCK: [InvestmentIncomeKind.DIVIDEND, InvestmentIncomeKind.JCP],
    ETF: [InvestmentIncomeKind.DIVIDEND],
    REIT: [InvestmentIncomeKind.REIT_INCOME],
};

/** Proventos (entram como receita na categoria Investimentos) e o resumo da carteira. */
@Injectable()
export class PortfolioService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private investments: InvestmentsService,
    ) { }

    // ─── Proventos ──────────────────────────────────────────────────────────
    async addIncome(userId: string, investmentId: string, dto: CreateIncomeDto) {
        const investment = await this.prisma.investment.findFirst({ where: { id: investmentId, userId } });
        if (!investment) throw new NotFoundException('Investimento não encontrado');

        const allowed = ALLOWED_INCOMES[investment.kind];
        if (!allowed) throw new BadRequestException('Este tipo de investimento não paga proventos.');
        if (!allowed.includes(dto.kind)) {
            throw new BadRequestException(
                investment.kind === InvestmentKind.REIT
                    ? 'FIIs pagam rendimento (REIT_INCOME).'
                    : 'Ações pagam dividendo ou JCP; ETFs, dividendo.',
            );
        }

        const account = await this.accounts.findUsable(userId, dto.accountId, { cardMessage: 'Use uma conta, não um cartão.' });
        if (account.type === AccountType.INVESTMENT) {
            throw new BadRequestException('Escolha a conta onde o dinheiro caiu.');
        }

        const date = toDateOnly(dto.date ?? todayDateOnly());
        const label = investment.ticker ? investment.ticker.toUpperCase() : investment.name;

        await this.prisma.$transaction(async (tx) => {
            const categoryId = await this.incomeCategoryId(tx, userId);
            const transaction = await tx.transaction.create({
                data: {
                    userId,
                    type: TransactionType.INCOME,
                    amount: dto.amount,
                    description: `${INCOME_LABEL[dto.kind]}: ${label}`,
                    date,
                    paid: true,
                    accountId: account.id,
                    categoryId,
                },
            });
            await tx.investmentIncome.create({
                data: { investmentId, kind: dto.kind, date, amount: dto.amount, transactionId: transaction.id },
            });
        });

        return this.investments.findOne(userId, investmentId);
    }

    /** Desfaz um provento (apaga a receita junto). */
    async removeIncome(userId: string, investmentId: string, incomeId: string) {
        const income = await this.prisma.investmentIncome.findFirst({
            where: { id: incomeId, investmentId, investment: { userId } },
        });
        if (!income) throw new NotFoundException('Provento não encontrado');

        if (income.transactionId) {
            await this.prisma.transaction.delete({ where: { id: income.transactionId } }); // cascade apaga o provento
        } else {
            await this.prisma.investmentIncome.delete({ where: { id: incomeId } });
        }
        return this.investments.findOne(userId, investmentId);
    }

    // ─── Resumo ─────────────────────────────────────────────────────────────
    async summary(userId: string) {
        const thisMonth = currentMonth();
        const [investments, incomes, targets] = await Promise.all([
            this.investments.findAll(userId),
            this.prisma.investmentIncome.findMany({
                where: { investment: { userId }, date: { gte: monthRange(shiftMonth(thisMonth, -11)).start } },
                include: { investment: { select: { id: true, name: true, ticker: true, kind: true } } },
                orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
            }),
            this.targets(userId),
        ]);

        let invested = 0;
        let value = 0;
        let withoutQuote = 0;
        const items: { kind: string; class: PortfolioClassName; value: number }[] = [];
        for (const i of investments) {
            const cost = Number(i.position.invested);
            // Sem cotação ainda: conta pelo custo, para o total não sumir
            const current = i.position.value === null ? cost : Number(i.position.value);
            if (i.position.value === null && cost > 0) withoutQuote += 1;
            invested += cost;
            value += current;
            items.push({ kind: i.kind, class: i.portfolioClass, value: current });
        }

        const incomeList = incomes.map((r) => ({ date: formatDateOnly(r.date), amount: r.amount.toNumber() }));
        const byMonth = incomesByMonth(incomeList, thisMonth);
        const { start } = monthRange(thisMonth);

        return {
            value: formatMoney(value),
            invested: formatMoney(invested),
            gain: formatMoney(value - invested),
            gainPercent: invested > 0 ? Math.round(((value - invested) / invested) * 10000) / 100 : null,
            withoutQuote,
            allocation: allocation(items, KIND_ORDER).map((a) => ({ ...a, value: formatMoney(a.value) })),
            // Carteira ideal: as cinco classes com o atual e a meta (null = sem carteira ideal)
            classes: classAllocation(items, targets).map((c) => ({ ...c, value: formatMoney(c.value) })),
            incomes: {
                total12Months: formatMoney(byMonth.total),
                monthlyAverage: formatMoney(byMonth.monthlyAverage),
                byMonth: byMonth.byMonth.map((m) => ({ month: m.month, total: formatMoney(m.total) })),
                thisMonth: incomes
                    .filter((r) => r.date >= start)
                    .map((r) => ({
                        id: r.id,
                        kind: r.kind,
                        date: formatDateOnly(r.date),
                        amount: r.amount.toFixed(2),
                        investment: r.investment,
                    })),
            },
        };
    }

    // ─── Carteira ideal ─────────────────────────────────────────────────────
    async updateTargets(userId: string, dto: UpdateTargetsDto) {
        // Classe com 0% não precisa de linha
        const targets = dto.targets.filter((t) => t.percent > 0);
        const error = targetsError(dto.targets);
        if (error) throw new BadRequestException(error);

        await this.prisma.$transaction([
            this.prisma.portfolioTarget.deleteMany({ where: { userId } }),
            this.prisma.portfolioTarget.createMany({
                data: targets.map((t) => ({ userId, class: t.class, percent: t.percent })),
            }),
        ]);
        return { targets: await this.targets(userId) };
    }

    private async targets(userId: string) {
        const rows = await this.prisma.portfolioTarget.findMany({ where: { userId } });
        return rows.map((r) => ({ class: r.class as PortfolioClassName, percent: r.percent.toNumber() }));
    }

    /** Categoria de receita "Investimentos": criada no primeiro provento. */
    private async incomeCategoryId(tx: Prisma.TransactionClient, userId: string) {
        const existing = await tx.category.findFirst({
            where: { userId, name: INCOME_CATEGORY.name, kind: INCOME_CATEGORY.kind },
        });
        if (existing) return existing.id;
        const created = await tx.category.create({ data: { userId, ...INCOME_CATEGORY } });
        return created.id;
    }
}