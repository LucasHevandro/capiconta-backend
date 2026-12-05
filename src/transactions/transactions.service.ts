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
    CategoryKind,
    Prisma,
    TransactionType,
} from '../generated/prisma/client';
import { formatDateOnly, monthRange, toDateOnly } from '../common/month';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { ListTransactionsQueryDto } from './dto/list-transactions-query.dto';

const ZERO = new Prisma.Decimal(0);

const TRANSACTION_INCLUDE = {
    account: { select: { id: true, name: true } },
    destinationAccount: { select: { id: true, name: true } },
    category: { select: { id: true, name: true, kind: true, color: true } },
    debtPayment: { select: { id: true } },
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
        const refs = await this.resolveRefs(userId, {
            type: dto.type,
            accountId: dto.accountId,
            destinationAccountId: dto.destinationAccountId ?? null,
            categoryId: dto.categoryId ?? null,
        });

        const transaction = await this.prisma.transaction.create({
            data: {
                userId,
                type: dto.type,
                amount: dto.amount,
                description: dto.description.trim(),
                date: toDateOnly(dto.date),
                paid: dto.paid ?? true,
                notes: dto.notes?.trim() || null,
                ...refs,
            },
            include: TRANSACTION_INCLUDE,
        });

        return this.toResponse(transaction);
    }

    async update(userId: string, id: string, dto: UpdateTransactionDto) {
        const current = await this.findOwned(userId, id);
        this.assertEditable(current);

        const previous: Refs = {
            type: current.type,
            accountId: current.accountId,
            destinationAccountId: current.destinationAccountId,
            categoryId: current.categoryId,
        };

        const refs = await this.resolveRefs(
            userId,
            {
                type: dto.type ?? current.type,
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

        const transaction = await this.prisma.transaction.update({
            where: { id },
            data: {
                type: dto.type,
                amount: dto.amount,
                description: dto.description?.trim(),
                date: dto.date ? toDateOnly(dto.date) : undefined,
                paid: dto.paid,
                notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
                ...refs,
            },
            include: TRANSACTION_INCLUDE,
        });

        return this.toResponse(transaction);
    }

    async remove(userId: string, id: string) {
        const current = await this.findOwned(userId, id);
        this.assertEditable(current);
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

    /** Pagamento de dívida mexe no saldo da dívida: só pode ser alterado pela tela de Dívidas. */
    private assertEditable(transaction: TransactionWithRelations) {
        if (transaction.debtPayment) {
            throw new ConflictException(
                'Este lançamento é um pagamento de dívida. Altere ou estorne pela tela de Dívidas.',
            );
        }
    }

    /**
     * Valida conta, destino e categoria conforme o tipo, e devolve os ids normalizados.
     * Conta/categoria arquivada só é aceita se já estava no lançamento (edição).
     */
    private async resolveRefs(userId: string, refs: Refs, previous?: Refs) {
        const isNew = (key: keyof Refs) => !previous || previous[key] !== refs[key];

        const account = await this.accounts.findOwned(userId, refs.accountId);
        if (account.archived && isNew('accountId')) {
            throw new BadRequestException(`A conta "${account.name}" está arquivada.`);
        }

        if (refs.type === TransactionType.TRANSFER) {
            if (!refs.destinationAccountId) {
                throw new BadRequestException('Informe a conta de destino da transferência.');
            }
            if (refs.destinationAccountId === refs.accountId) {
                throw new BadRequestException(
                    'A conta de destino precisa ser diferente da conta de origem.',
                );
            }
            const destination = await this.accounts.findOwned(
                userId,
                refs.destinationAccountId,
            );
            if (destination.archived && isNew('destinationAccountId')) {
                throw new BadRequestException(
                    `A conta "${destination.name}" está arquivada.`,
                );
            }
            return {
                accountId: refs.accountId,
                destinationAccountId: refs.destinationAccountId,
                categoryId: null,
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
            accountId: refs.accountId,
            destinationAccountId: null,
            categoryId: refs.categoryId,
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
            isDebtPayment: Boolean(t.debtPayment),
            createdAt: t.createdAt,
        };
    }
}