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
import { isUniqueViolation } from '../common/prisma-errors';
import {
    currentMonth,
    dueDateFor,
    formatDateOnly,
    monthRange,
    toDateOnly,
    todayDateOnly,
} from '../common/month';
import { invoiceMonthForAccount } from '../cards/invoice';
import { CreateRecurrenceDto } from './dto/create-recurrence.dto';
import { UpdateRecurrenceDto } from './dto/update-recurrence.dto';
import { PayRecurrenceDto } from './dto/pay-recurrence.dto';

const ZERO = new Prisma.Decimal(0);

const RECURRENCE_INCLUDE = {
    account: { select: { id: true, name: true } },
    category: { select: { id: true, name: true, color: true } },
} satisfies Prisma.RecurrenceInclude;

type RecurrenceWithRelations = Prisma.RecurrenceGetPayload<{
    include: typeof RECURRENCE_INCLUDE;
}>;

interface MonthTransaction {
    id: string;
    amount: Prisma.Decimal;
    date: Date;
    paid: boolean;
    recurrenceId: string | null;
}

type OccurrenceStatus = 'PAID' | 'PENDING' | 'OVERDUE';

@Injectable()
export class RecurrencesService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private categories: CategoriesService,
    ) { }

    // ─── Listagem do mês ────────────────────────────────────────────────────
    async findAll(userId: string, monthParam?: string) {
        const { month } = monthRange(monthParam);

        const recurrences = await this.prisma.recurrence.findMany({
            where: { userId },
            include: RECURRENCE_INCLUDE,
            orderBy: [{ active: 'desc' }, { dayOfMonth: 'asc' }, { description: 'asc' }],
        });

        const items = await this.buildItems(userId, recurrences, month);
        return { month, summary: this.summarize(items), items };
    }

    async findForMonths(userId: string, months: string[]) {
        const recurrences = await this.prisma.recurrence.findMany({
            where: { userId },
            include: RECURRENCE_INCLUDE,
            orderBy: [{ active: 'desc' }, { dayOfMonth: 'asc' }, { description: 'asc' }],
        });

        const data = await this.loadOccurrenceData(userId, recurrences, months);
        return new Map(months.map((month) => [month, this.mapItems(recurrences, month, data)]));
    }

    async findOne(userId: string, id: string, monthParam?: string) {
        const recurrence = await this.findOwned(userId, id);
        const [item] = await this.buildItems(
            userId,
            [recurrence],
            monthParam ?? currentMonth(),
        );
        return item;
    }

    // ─── CRUD ───────────────────────────────────────────────────────────────
    async create(userId: string, dto: CreateRecurrenceDto) {
        await this.validateRefs(userId, dto.type, dto.accountId, dto.categoryId);

        const startDate = toDateOnly(dto.startDate ?? `${currentMonth()}-01`);
        const endDate = dto.endDate ? toDateOnly(dto.endDate) : null;
        this.assertPeriod(startDate, endDate);

        const recurrence = await this.prisma.recurrence.create({
            data: {
                userId,
                type: dto.type,
                description: dto.description.trim(),
                amount: dto.amount,
                variable: dto.variable ?? false,
                dayOfMonth: dto.dayOfMonth,
                startDate,
                endDate,
                accountId: dto.accountId,
                categoryId: dto.categoryId,
            },
        });

        return this.findOne(userId, recurrence.id);
    }

    async update(userId: string, id: string, dto: UpdateRecurrenceDto) {
        const current = await this.findOwned(userId, id);

        const type = dto.type ?? current.type;
        const accountId = dto.accountId ?? current.accountId;
        const categoryId = dto.categoryId ?? current.categoryId;
        if (!categoryId) throw new BadRequestException('Escolha uma categoria.');

        await this.validateRefs(userId, type, accountId, categoryId, {
            accountId: current.accountId,
            categoryId: current.categoryId,
        });

        const startDate = dto.startDate ? toDateOnly(dto.startDate) : current.startDate;
        const endDate =
            dto.endDate === undefined
                ? current.endDate
                : dto.endDate
                    ? toDateOnly(dto.endDate)
                    : null;
        this.assertPeriod(startDate, endDate);

        await this.prisma.recurrence.update({
            where: { id },
            data: {
                type: dto.type,
                description: dto.description?.trim(),
                amount: dto.amount,
                variable: dto.variable,
                dayOfMonth: dto.dayOfMonth,
                startDate,
                endDate,
                accountId,
                categoryId,
                active: dto.active,
            },
        });

        return this.findOne(userId, id);
    }

    /** Exclui a conta fixa; lançamentos já pagos continuam, só perdem o vínculo. */
    async remove(userId: string, id: string) {
        await this.findOwned(userId, id);
        await this.prisma.recurrence.delete({ where: { id } });
    }

    // ─── Marcar / desmarcar como paga ───────────────────────────────────────
    async pay(userId: string, id: string, dto: PayRecurrenceDto) {
        const recurrence = await this.findOwned(userId, id);

        if (!this.appliesTo(recurrence, dto.month)) {
            throw new BadRequestException('Esta conta fixa não vale para este mês.');
        }
        if (!recurrence.categoryId) {
            throw new BadRequestException('Defina uma categoria para esta conta fixa antes de pagar.');
        }

        const accountId = dto.accountId ?? recurrence.accountId;
        const account = await this.accounts.findOwned(userId, accountId);
        if (account.archived && accountId !== recurrence.accountId) {
            throw new BadRequestException(`A conta "${account.name}" está arquivada.`);
        }

        const expected = (await this.expectedAmounts(userId, [recurrence])).get(id) ?? recurrence.amount;
        const today = todayDateOnly();
        const date =
            dto.date ?? (today.startsWith(dto.month) ? today : dueDateFor(dto.month, recurrence.dayOfMonth));

        try {
            await this.prisma.transaction.create({
                data: {
                    userId,
                    type: recurrence.type,
                    amount: dto.amount ?? expected,
                    description: recurrence.description,
                    date: toDateOnly(date),
                    paid: true,
                    accountId,
                    categoryId: recurrence.categoryId,
                    recurrenceId: recurrence.id,
                    referenceMonth: dto.month,
                    // Conta fixa paga no cartão: grava a fatura (não muda se os dias do cartão mudarem)
                    invoiceMonth: invoiceMonthForAccount(account, date),
                },
            });
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw new ConflictException('Esta conta fixa já foi marcada como paga neste mês.');
            }
            throw error;
        }

        return this.findOne(userId, id, dto.month);
    }

    async unpay(userId: string, id: string, month: string) {
        await this.findOwned(userId, id);

        const transaction = await this.prisma.transaction.findFirst({
            where: { userId, recurrenceId: id, referenceMonth: month },
            include: { debtPayment: { select: { id: true } } },
        });
        if (!transaction) {
            throw new NotFoundException('Esta conta fixa não está marcada como paga neste mês.');
        }
        if (transaction.debtPayment) {
            throw new ConflictException('Este pagamento está ligado a uma dívida. Estorne pela tela de Dívidas.');
        }

        await this.prisma.transaction.delete({ where: { id: transaction.id } });
        return this.findOne(userId, id, month);
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    async findOwned(userId: string, id: string) {
        const recurrence = await this.prisma.recurrence.findFirst({
            where: { id, userId },
            include: RECURRENCE_INCLUDE,
        });
        if (!recurrence) throw new NotFoundException('Conta fixa não encontrada');
        return recurrence;
    }

    /** A conta fixa vale no mês se está ativa e o mês está entre início e fim. */
    private appliesTo(r: { active: boolean; startDate: Date; endDate: Date | null }, month: string) {
        if (!r.active) return false;
        if (formatDateOnly(r.startDate).slice(0, 7) > month) return false;
        if (r.endDate && formatDateOnly(r.endDate).slice(0, 7) < month) return false;
        return true;
    }

    private assertPeriod(startDate: Date, endDate: Date | null) {
        if (endDate && endDate < startDate) {
            throw new BadRequestException('A data de fim precisa ser depois do início.');
        }
    }

    private async validateRefs(
        userId: string,
        type: TransactionType,
        accountId: string,
        categoryId: string,
        previous?: { accountId: string; categoryId: string | null },
    ) {
        if (type === TransactionType.TRANSFER) {
            throw new BadRequestException('Conta fixa deve ser entrada ou saída.');
        }

        const account = await this.accounts.findOwned(userId, accountId);
        if (account.archived && previous?.accountId !== accountId) {
            throw new BadRequestException(`A conta "${account.name}" está arquivada.`);
        }

        const category = await this.categories.findOwned(userId, categoryId);
        const expected = type === TransactionType.INCOME ? CategoryKind.INCOME : CategoryKind.EXPENSE;
        if (category.kind !== expected) {
            throw new BadRequestException(
                type === TransactionType.INCOME ? 'Use uma categoria de entrada.' : 'Use uma categoria de saída.',
            );
        }
        if (category.archived && previous?.categoryId !== categoryId) {
            throw new BadRequestException(`A categoria "${category.name}" está arquivada.`);
        }
    }

    /** Para contas de valor variável: média dos últimos 3 pagamentos. */
    private async expectedAmounts(userId: string, recurrences: { id: string; variable: boolean }[]) {
        const result = new Map<string, Prisma.Decimal>();
        const variableIds = recurrences.filter((r) => r.variable).map((r) => r.id);
        if (variableIds.length === 0) return result;

        const history = await this.prisma.transaction.findMany({
            where: { userId, recurrenceId: { in: variableIds }, referenceMonth: { not: null } },
            select: { recurrenceId: true, amount: true },
            orderBy: { referenceMonth: 'desc' },
        });

        // Já vem do mais recente para o mais antigo: guarda os 3 primeiros de cada conta
        const lastThree = new Map<string, Prisma.Decimal[]>();
        for (const h of history) {
            const list = lastThree.get(h.recurrenceId!) ?? [];
            if (list.length < 3) list.push(h.amount);
            lastThree.set(h.recurrenceId!, list);
        }
        for (const [id, last] of lastThree) {
            const sum = last.reduce((total, amount) => total.plus(amount), ZERO);
            result.set(id, sum.dividedBy(last.length).toDecimalPlaces(2));
        }

        return result;
    }

    private async buildItems(userId: string, recurrences: RecurrenceWithRelations[], month: string) {
        const data = await this.loadOccurrenceData(userId, recurrences, [month]);
        return this.mapItems(recurrences, month, data);
    }

    /** Lançamentos das contas fixas nos meses pedidos e o valor esperado das variáveis. */
    private async loadOccurrenceData(userId: string, recurrences: RecurrenceWithRelations[], months: string[]) {
        const ids = recurrences.map((r) => r.id);

        const [transactions, expected] = await Promise.all([
            ids.length && months.length
                ? this.prisma.transaction.findMany({
                    where: { userId, recurrenceId: { in: ids }, referenceMonth: { in: months } },
                    select: { id: true, amount: true, date: true, paid: true, recurrenceId: true, referenceMonth: true },
                })
                : Promise.resolve([] as (MonthTransaction & { referenceMonth: string | null })[]),
            this.expectedAmounts(userId, recurrences),
        ]);

        // Uma ocorrência por conta fixa e mês (o primeiro lançamento encontrado, como antes)
        const byOccurrence = new Map<string, MonthTransaction>();
        for (const t of transactions) {
            const key = `${t.recurrenceId}|${t.referenceMonth}`;
            if (!byOccurrence.has(key)) byOccurrence.set(key, t);
        }

        return { byOccurrence, expected, today: todayDateOnly() };
    }

    private mapItems(
        recurrences: RecurrenceWithRelations[],
        month: string,
        { byOccurrence, expected, today }: Awaited<ReturnType<RecurrencesService['loadOccurrenceData']>>,
    ) {
        return recurrences.map((r) => {
            const transaction = byOccurrence.get(`${r.id}|${month}`) ?? null;
            const applies = this.appliesTo(r, month);
            const dueDate = dueDateFor(month, r.dayOfMonth);
            const expectedAmount = expected.get(r.id) ?? r.amount;

            const status: OccurrenceStatus | null = !applies
                ? null
                : transaction
                    ? 'PAID'
                    : dueDate < today
                        ? 'OVERDUE'
                        : 'PENDING';

            return {
                id: r.id,
                type: r.type,
                description: r.description,
                amount: r.amount.toFixed(2),
                variable: r.variable,
                expectedAmount: expectedAmount.toFixed(2),
                dayOfMonth: r.dayOfMonth,
                startDate: formatDateOnly(r.startDate),
                endDate: r.endDate ? formatDateOnly(r.endDate) : null,
                active: r.active,
                account: r.account,
                category: r.category,
                occurrence: {
                    month,
                    dueDate,
                    applies,
                    status,
                    transaction: transaction
                        ? {
                            id: transaction.id,
                            amount: transaction.amount.toFixed(2),
                            date: formatDateOnly(transaction.date),
                            paid: transaction.paid,
                        }
                        : null,
                },
            };
        });
    }

    private summarize(items: ReturnType<RecurrencesService['mapItems']>) {
        const totals = {
            [TransactionType.INCOME]: { total: ZERO, done: ZERO, pending: ZERO },
            [TransactionType.EXPENSE]: { total: ZERO, done: ZERO, pending: ZERO },
        } as Record<'INCOME' | 'EXPENSE', { total: Prisma.Decimal; done: Prisma.Decimal; pending: Prisma.Decimal }>;
        let pendingCount = 0;
        let overdueCount = 0;

        for (const item of items) {
            if (!item.occurrence.applies || item.type === TransactionType.TRANSFER) continue;
            const bucket = totals[item.type];
            const paidAmount = item.occurrence.transaction?.amount;

            if (paidAmount) {
                bucket.total = bucket.total.plus(paidAmount);
                bucket.done = bucket.done.plus(paidAmount);
            } else {
                bucket.total = bucket.total.plus(item.expectedAmount);
                bucket.pending = bucket.pending.plus(item.expectedAmount);
                pendingCount++;
                if (item.occurrence.status === 'OVERDUE') overdueCount++;
            }
        }

        return {
            income: {
                total: totals.INCOME.total.toFixed(2),
                received: totals.INCOME.done.toFixed(2),
                pending: totals.INCOME.pending.toFixed(2),
            },
            expense: {
                total: totals.EXPENSE.total.toFixed(2),
                paid: totals.EXPENSE.done.toFixed(2),
                pending: totals.EXPENSE.pending.toFixed(2),
            },
            pendingCount,
            overdueCount,
        };
    }
}