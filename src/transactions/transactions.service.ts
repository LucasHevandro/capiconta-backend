import { randomUUID } from 'node:crypto';
import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../accounts/accounts.service';
import { CategoriesService } from '../categories/categories.service';
import {
    AccountType,
    CategoryKind,
    Prisma,
    TransactionType,
    type Account,
} from '../generated/prisma/client';
import {
    formatDateOnly,
    monthRange,
    shiftDate,
    shiftMonth,
    toDateOnly,
    todayDateOnly,
} from '../common/month';
import { cardCycle, invoiceMonthFor } from '../cards/invoice';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { ListTransactionsQueryDto } from './dto/list-transactions-query.dto';
import type { TransactionScope } from './dto/transaction-scope-query.dto';
import { formatMoney, toCents } from '../common/money';
import { payslipTotals } from '../recurrences/payslip';
import { pickShortcuts, rankSuggestions } from './suggestions';
import { importPlan } from './statement-import';
import { ImportTransactionsDto } from './dto/import-transactions.dto';

const ZERO = new Prisma.Decimal(0);

/** Holerite do lançamento (salário): linhas e totais. null nos demais. */
function payslipResponse(
    lines: { id: string; kind: 'EARNING' | 'DEDUCTION'; name: string; amount: Prisma.Decimal; debtPaymentId: string | null }[],
) {
    if (lines.length === 0) return null;
    const totals = payslipTotals(lines.map((l) => ({ kind: l.kind, amount: l.amount.toNumber() })));
    return {
        gross: formatMoney(totals.gross),
        deductions: formatMoney(totals.deductions),
        net: formatMoney(totals.net),
        lines: lines.map((l) => ({
            id: l.id,
            kind: l.kind,
            name: l.name,
            amount: l.amount.toFixed(2),
            paysDebt: l.debtPaymentId !== null,
        })),
    };
}

const TRANSACTION_INCLUDE = {
    account: { select: { id: true, name: true, type: true } },
    destinationAccount: { select: { id: true, name: true, type: true } },
    category: { select: { id: true, name: true, kind: true, color: true } },
    debtPayment: { select: { id: true } },
    goalContribution: { select: { id: true } },
    investmentOperation: { select: { id: true } },
    investmentIncome: { select: { id: true } },
    payslipLines: {
        orderBy: { sortOrder: 'asc' },
        select: { id: true, kind: true, name: true, amount: true, debtPaymentId: true },
    },
} satisfies Prisma.TransactionInclude;

type TransactionWithRelations = Prisma.TransactionGetPayload<{
    include: typeof TRANSACTION_INCLUDE;
}>;

interface Refs {
    type: TransactionType;
    accountId: string;
    destinationAccountId: string | null;
    categoryId: string | null;
}

const isCard = (account: Account | null | undefined) =>
    account?.type === AccountType.CREDIT_CARD;

@Injectable()
export class TransactionsService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private categories: CategoriesService,
    ) { }

    // ─── Listagem ───────────────────────────────────────────────────────────
    async findAll(userId: string, query: ListTransactionsQueryDto) {
        const { month, start, end } = monthRange(query.month);
        const page = query.page ?? 1;
        const limit = query.limit ?? 50;
        const search = query.search?.trim();

        const where: Prisma.TransactionWhereInput = {
            userId,
            date: { gte: start, lt: end },
            type: query.type,
            categoryId: query.categoryId,
            paid: query.paid,
            ...(query.accountId && {
                OR: [
                    { accountId: query.accountId },
                    { destinationAccountId: query.accountId },
                ],
            }),
            ...(search && {
                description: { contains: search, mode: 'insensitive' },
            }),
        };

        const [items, total] = await this.prisma.$transaction([
            this.prisma.transaction.findMany({
                where,
                include: TRANSACTION_INCLUDE,
                orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
            this.prisma.transaction.count({ where }),
        ]);

        return {
            month,
            page,
            limit,
            total,
            items: items.map((t) => this.toResponse(t)),
        };
    }

    // ─── Sugestões (lançamento rápido) ──────────────────────────────────────
    /**
     * O que a pessoa mais lança à mão nos últimos 4 meses: atalhos de um toque e a lista que a
     * tela usa para preencher categoria e conta pela descrição. Ficam de fora os lançamentos que o
     * app gera sozinho (contas fixas, parcelas seguintes, dívidas, metas e investimentos) e os de
     * contas ou categorias arquivadas.
     */
    async suggestions(userId: string) {
        const today = todayDateOnly();
        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                date: { gte: toDateOnly(shiftDate(today, -4)), lte: toDateOnly(today) }, // shiftDate anda em meses
                recurrenceId: null,
                OR: [{ installmentNumber: null }, { installmentNumber: 1 }],
                debtPayment: { is: null },
                goalContribution: { is: null },
                investmentOperation: { is: null },
                investmentIncome: { is: null },
                account: { archived: false },
                AND: [
                    { OR: [{ categoryId: null }, { category: { archived: false } }] },
                    { OR: [{ destinationAccountId: null }, { destinationAccount: { archived: false } }] },
                ],
            },
            select: {
                type: true,
                description: true,
                categoryId: true,
                accountId: true,
                destinationAccountId: true,
                amount: true,
                installmentTotal: true,
                date: true,
            },
            orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
            take: 3000,
        });

        const ranked = rankSuggestions(
            rows.map((r) => ({
                type: r.type,
                description: r.description,
                categoryId: r.categoryId,
                accountId: r.accountId,
                destinationAccountId: r.destinationAccountId,
                // Parcelada: o valor da compra inteira, que é o que a pessoa digita
                amount: r.amount.toNumber() * (r.installmentTotal ?? 1),
                date: formatDateOnly(r.date),
            })),
            today,
        );
        const toResponse = (s: (typeof ranked)[number]) => ({ ...s, amount: formatMoney(s.amount) });
        return {
            shortcuts: pickShortcuts(ranked).map(toResponse),
            history: ranked.slice(0, 150).map(toResponse),
        };
    }

    // ─── Resumo do mês ──────────────────────────────────────────────────────
    async summary(userId: string, monthParam?: string) {
        const { month, start, end } = monthRange(monthParam);

        const rows = await this.prisma.transaction.groupBy({
            by: ['type', 'paid'],
            where: {
                userId,
                date: { gte: start, lt: end },
                type: { in: [TransactionType.INCOME, TransactionType.EXPENSE] },
            },
            _sum: { amount: true },
            _count: { _all: true },
        });

        const sum = (type: TransactionType, paid: boolean) =>
            rows.find((r) => r.type === type && r.paid === paid)?._sum.amount ?? ZERO;
        const count = rows.reduce((total, r) => total + r._count._all, 0);

        const incomePaid = sum(TransactionType.INCOME, true);
        const incomePending = sum(TransactionType.INCOME, false);
        const expensePaid = sum(TransactionType.EXPENSE, true);
        const expensePending = sum(TransactionType.EXPENSE, false);
        const incomeTotal = incomePaid.plus(incomePending);
        const expenseTotal = expensePaid.plus(expensePending);

        return {
            month,
            count,
            income: {
                paid: incomePaid.toFixed(2),
                pending: incomePending.toFixed(2),
                total: incomeTotal.toFixed(2),
            },
            expense: {
                paid: expensePaid.toFixed(2),
                pending: expensePending.toFixed(2),
                total: expenseTotal.toFixed(2),
            },
            result: incomeTotal.minus(expenseTotal).toFixed(2),
        };
    }

    // ─── CRUD ───────────────────────────────────────────────────────────────
    async findOne(userId: string, id: string) {
        return this.toResponse(await this.findOwned(userId, id));
    }

    async create(userId: string, dto: CreateTransactionDto) {
        const { data: refs, origin, destination } = await this.resolveRefs(userId, {
            type: dto.type,
            accountId: dto.accountId,
            destinationAccountId: dto.destinationAccountId ?? null,
            categoryId: dto.categoryId ?? null,
        });

        const installments = dto.installments ?? 1;
        const alreadyPaid = dto.paidInstallments ?? 0;
        if (installments > 1 && !(isCard(origin) && dto.type === TransactionType.EXPENSE)) {
            throw new BadRequestException('Parcelamento só vale para compras no cartão de crédito.');
        }
        if (alreadyPaid >= installments) {
            throw new BadRequestException('As parcelas já pagas precisam ser menos que o total.');
        }

        const base = {
            userId,
            type: dto.type,
            description: dto.description.trim(),
            paid: isCard(origin) ? true : (dto.paid ?? true),
            notes: dto.notes?.trim() || null,
            ...refs,
        };

        if (installments === 1) {
            const transaction = await this.prisma.transaction.create({
                data: {
                    ...base,
                    amount: dto.amount,
                    date: toDateOnly(dto.date),
                    invoiceMonth: this.invoiceMonth(dto.type, origin, destination, dto.date, dto.invoiceMonth),
                },
                include: TRANSACTION_INCLUDE,
            });
            return this.toResponse(transaction);
        }

        // Parcelas iguais; os centavos que sobram ficam na primeira
        const totalCents = toCents(dto.amount);
        const baseCents = Math.floor(totalCents / installments);
        if (baseCents < 1) {
            throw new BadRequestException('Valor pequeno demais para esse número de parcelas.');
        }
        const firstCents = totalCents - baseCents * (installments - 1);
        const groupId = randomUUID();
        const cycle = cardCycle(origin);

        const operations: Prisma.PrismaPromise<TransactionWithRelations>[] = [];

        for (let n = alreadyPaid + 1; n <= installments; n++) {
            const date = shiftDate(dto.date, n - 1);
            operations.push(
                this.prisma.transaction.create({
                    data: {
                        ...base,
                        amount: (n === 1 ? firstCents : baseCents) / 100,
                        date: toDateOnly(date),
                        invoiceMonth: dto.invoiceMonth
                            ? shiftMonth(dto.invoiceMonth, n - 1)
                            : invoiceMonthFor(date, cycle),
                        installmentGroupId: groupId,
                        installmentNumber: n,
                        installmentTotal: installments,
                    },
                    include: TRANSACTION_INCLUDE,
                }),
            );
        }
        const created = await this.prisma.$transaction(operations);
        return this.toResponse(created[0]);
    }

    /**
     * Importa um extrato já revisado: cada linha vira um lançamento pago, pela mesma regra do
     * lançamento manual (fatura do cartão, categoria do tipo certo). O que já existe na conta não
     * entra de novo. Uma linha recusada não impede as outras; volta com o motivo.
     */
    async importStatement(userId: string, dto: ImportTransactionsDto) {
        const dates = dto.rows.map((r) => r.date).sort();
        const existing = await this.prisma.transaction.findMany({
            where: {
                userId,
                accountId: dto.accountId,
                date: { gte: toDateOnly(dates[0]), lte: toDateOnly(dates[dates.length - 1]) },
            },
            select: { date: true, type: true, amount: true, description: true },
        });
        const plan = importPlan(
            existing.map((e) => ({
                date: e.date.toISOString().slice(0, 10),
                type: e.type,
                amount: e.amount.toNumber(),
                description: e.description,
            })),
            dto.rows,
        );

        let created = 0;
        const failed: { index: number; message: string }[] = [];
        for (const [index, row] of dto.rows.entries()) {
            if (!plan[index]) continue;
            try {
                await this.create(userId, {
                    type: row.type === 'INCOME' ? TransactionType.INCOME : TransactionType.EXPENSE,
                    amount: row.amount,
                    description: row.description,
                    date: row.date,
                    accountId: dto.accountId,
                    categoryId: row.categoryId,
                    paid: true,
                });
                created++;
            } catch (error) {
                failed.push({ index, message: (error as Error).message });
            }
        }
        return { created, skipped: plan.filter((keep) => !keep).length, failed };
    }

    async update(userId: string, id: string, dto: UpdateTransactionDto, scope: TransactionScope = 'one') {
        const current = await this.findOwned(userId, id);
        this.assertEditable(current);

        const previous: Refs = {
            type: current.type,
            accountId: current.accountId,
            destinationAccountId: current.destinationAccountId,
            categoryId: current.categoryId,
        };
        const type = dto.type ?? current.type;

        const { data: refs, origin, destination } = await this.resolveRefs(
            userId,
            {
                type,
                accountId: dto.accountId ?? current.accountId,
                destinationAccountId:
                    dto.destinationAccountId !== undefined
                        ? dto.destinationAccountId
                        : current.destinationAccountId,
                categoryId:
                    dto.categoryId !== undefined ? dto.categoryId : current.categoryId,
            },
            previous,
        );

        // Recalcula a fatura só se algo que a define mudou de fato. O formulário reenvia
        // todos os campos; comparar com o que já está gravado evita mover a compra de
        // fatura quando só a descrição foi corrigida.
        const date = dto.date ?? formatDateOnly(current.date);
        const placementChanged =
            type !== current.type ||
            refs.accountId !== current.accountId ||
            refs.destinationAccountId !== current.destinationAccountId ||
            date !== formatDateOnly(current.date) ||
            (dto.invoiceMonth !== undefined && dto.invoiceMonth !== current.invoiceMonth);
        const invoiceMonth = placementChanged
            ? this.invoiceMonth(type, origin, destination, date, dto.invoiceMonth)
            : undefined;

        // Parcela que saiu do cartão deixa de fazer parte da compra parcelada
        const leavesGroup = Boolean(current.installmentGroupId) && !isCard(origin);

        const transaction = await this.prisma.transaction.update({
            where: { id },
            data: {
                type: dto.type,
                amount: dto.amount,
                description: dto.description?.trim(),
                date: dto.date ? toDateOnly(dto.date) : undefined,
                paid: isCard(origin) ? true : dto.paid,
                notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
                invoiceMonth,
                ...refs,
                ...(leavesGroup && {
                    installmentGroupId: null,
                    installmentNumber: null,
                    installmentTotal: null,
                }),
            },
            include: TRANSACTION_INCLUDE,
        });

        if (scope === 'group' && current.installmentGroupId && !leavesGroup) {
            await this.prisma.transaction.updateMany({
                where: {
                    userId,
                    installmentGroupId: current.installmentGroupId,
                    id: { not: id },
                },
                data: {
                    description: dto.description?.trim(),
                    categoryId: dto.categoryId !== undefined ? refs.categoryId : undefined,
                    notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
                },
            });
        }

        return this.toResponse(transaction);
    }

    async remove(userId: string, id: string, scope: TransactionScope = 'one') {
        const current = await this.findOwned(userId, id);
        this.assertEditable(current);

        if (scope === 'group' && current.installmentGroupId) {
            await this.prisma.transaction.deleteMany({
                where: { userId, installmentGroupId: current.installmentGroupId },
            });
            return;
        }
        await this.prisma.transaction.delete({ where: { id } });
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    private async findOwned(userId: string, id: string) {
        const transaction = await this.prisma.transaction.findFirst({
            where: { id, userId },
            include: TRANSACTION_INCLUDE,
        });
        if (!transaction) throw new NotFoundException('Lançamento não encontrado');
        return transaction;
    }

    /**
     * Lançamentos gerados por outra tela só mudam por ela:
     * - pagamento de dívida mexe no saldo da dívida;
     * - aporte/retirada de meta é o valor guardado na meta (excluir aqui apagaria o aporte junto);
     * - compra, venda e provento de investimento mexem na posição do ativo;
     * - salário com holerite: o valor é o líquido das linhas (e pode ter pago um consignado).
     */
    private assertEditable(transaction: TransactionWithRelations) {
        if (transaction.debtPayment) {
            throw new ConflictException(
                'Este lançamento é um pagamento de dívida. Altere ou estorne pela tela de Dívidas.',
            );
        }
        if (transaction.goalContribution) {
            throw new ConflictException(
                'Este lançamento é um aporte ou retirada de meta. Para desfazer, use o histórico da meta em Metas.',
            );
        }
        if (transaction.investmentOperation || transaction.investmentIncome) {
            throw new ConflictException(
                'Este lançamento é uma operação ou provento de investimento. Para desfazer, use o histórico do ativo em Investimentos.',
            );
        }
        if (transaction.payslipLines.length > 0) {
            throw new ConflictException(
                'Este lançamento é o líquido de um holerite. Para alterar ou desfazer, use a conta fixa em Contas fixas.',
            );
        }
    }

    /**
     * Fatura do lançamento:
     * - compra/estorno no cartão → pela data e pelo fechamento (ou a informada);
     * - transferência para o cartão (pagamento) → mês do pagamento (ou a informada);
     * - fora do cartão → null.
     */
    private invoiceMonth(
        type: TransactionType,
        origin: Account,
        destination: Account | null,
        date: string,
        explicit?: string | null,
    ): string | null {
        if (isCard(origin) && type !== TransactionType.TRANSFER) {
            return explicit ?? invoiceMonthFor(date, cardCycle(origin));
        }
        if (type === TransactionType.TRANSFER && isCard(destination)) {
            return explicit ?? date.slice(0, 7);
        }
        return null;
    }

    /**
     * Valida conta, destino e categoria conforme o tipo, e devolve os ids normalizados.
     * Conta/categoria arquivada só é aceita se já estava no lançamento (edição).
     */
    private async resolveRefs(userId: string, refs: Refs, previous?: Refs) {
        const isNew = (key: keyof Refs) => !previous || previous[key] !== refs[key];

        const origin = await this.accounts.findUsable(userId, refs.accountId, { previous: previous?.accountId });

        if (refs.type === TransactionType.TRANSFER) {
            if (isCard(origin)) {
                throw new BadRequestException(
                    'O cartão não pode ser origem de transferência. Para pagar a fatura, transfira da conta para o cartão.',
                );
            }
            if (!refs.destinationAccountId) {
                throw new BadRequestException('Informe a conta de destino da transferência.');
            }
            if (refs.destinationAccountId === refs.accountId) {
                throw new BadRequestException(
                    'A conta de destino precisa ser diferente da conta de origem.',
                );
            }
            const destination = await this.accounts.findUsable(userId, refs.destinationAccountId, {
                previous: previous?.destinationAccountId,
            });
            return {
                data: {
                    accountId: refs.accountId,
                    destinationAccountId: refs.destinationAccountId,
                    categoryId: null,
                },
                origin,
                destination,
            };
        }

        if (!refs.categoryId) {
            throw new BadRequestException('Escolha uma categoria.');
        }
        const category = await this.categories.findOwned(userId, refs.categoryId);

        const expected =
            refs.type === TransactionType.INCOME
                ? CategoryKind.INCOME
                : CategoryKind.EXPENSE;
        if (category.kind !== expected) {
            throw new BadRequestException(
                refs.type === TransactionType.INCOME
                    ? 'Use uma categoria de entrada.'
                    : 'Use uma categoria de saída.',
            );
        }
        if (category.archived && isNew('categoryId')) {
            throw new BadRequestException(
                `A categoria "${category.name}" está arquivada.`,
            );
        }

        return {
            data: {
                accountId: refs.accountId,
                destinationAccountId: null,
                categoryId: refs.categoryId,
            },
            origin,
            destination: null,
        };
    }

    private toResponse(t: TransactionWithRelations) {
        return {
            id: t.id,
            type: t.type,
            amount: t.amount.toFixed(2),
            description: t.description,
            date: formatDateOnly(t.date),
            paid: t.paid,
            notes: t.notes,
            account: t.account,
            destinationAccount: t.destinationAccount,
            category: t.category,
            recurrenceId: t.recurrenceId,
            referenceMonth: t.referenceMonth,
            invoiceMonth: t.invoiceMonth,
            installment: t.installmentGroupId
                ? {
                    groupId: t.installmentGroupId,
                    number: t.installmentNumber,
                    total: t.installmentTotal,
                }
                : null,
            isDebtPayment: Boolean(t.debtPayment),
            isGoalContribution: Boolean(t.goalContribution),
            isInvestment: Boolean(t.investmentOperation || t.investmentIncome),
            payslip: payslipResponse(t.payslipLines),
            createdAt: t.createdAt,
        };
    }
}