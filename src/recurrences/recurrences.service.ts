import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../accounts/accounts.service';
import { CategoriesService } from '../categories/categories.service';
import { DebtPaymentsService } from '../debts/debt-payments.service';
import {
    CategoryKind,
    DebtStatus,
    PayslipItemKind,
    PayslipItemMode,
    Prisma,
    RecurrenceKind,
    TransactionType,
} from '../generated/prisma/client';
import { isUniqueViolation } from '../common/prisma-errors';
import { formatMoney, roundMoney } from '../common/money';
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
import { RecurrenceItemDto } from './dto/recurrence-item.dto';
import {
    payslipAverages,
    payslipDefaults,
    payslipExpected,
    payslipItemsError,
    payslipTotals,
    type PayslipItemRule,
} from './payslip';

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);

const RECURRENCE_INCLUDE = {
    account: { select: { id: true, name: true } },
    category: { select: { id: true, name: true, color: true } },
    items: {
        orderBy: { sortOrder: 'asc' },
        include: { debt: { select: { id: true, name: true } } },
    },
} satisfies Prisma.RecurrenceInclude;

type RecurrenceWithRelations = Prisma.RecurrenceGetPayload<{
    include: typeof RECURRENCE_INCLUDE;
}>;

type RecurrenceItemRow = RecurrenceWithRelations['items'][number];

interface MonthTransaction {
    id: string;
    amount: Prisma.Decimal;
    date: Date;
    paid: boolean;
    recurrenceId: string | null;
    payslipLines?: {
        id: string;
        kind: string;
        name: string;
        amount: Prisma.Decimal;
        debtPaymentId: string | null;
    }[];
}

/** Item do holerite pronto para gravar (percentual já como fração). */
interface ItemInput extends Omit<PayslipItemRule, 'id'> {
    id?: string;
}

type OccurrenceStatus = 'PAID' | 'PENDING' | 'OVERDUE';

const isPayslip = (r: { kind: RecurrenceKind }) => r.kind === RecurrenceKind.PAYSLIP;

/** Item gravado → regra pura. */
function toRule(item: RecurrenceItemRow): PayslipItemRule {
    return {
        id: item.id,
        kind: item.kind,
        mode: item.mode,
        name: item.name,
        amount: item.amount ? item.amount.toNumber() : null,
        percent: item.percent ? item.percent.toNumber() : null,
        debtId: item.debtId,
        taxFree: item.taxFree,
    };
}

@Injectable()
export class RecurrencesService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private categories: CategoriesService,
        private debtPayments: DebtPaymentsService,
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

        const kind = dto.kind ?? RecurrenceKind.SIMPLE;
        let amount: number;
        let items: ItemInput[] = [];

        if (kind === RecurrenceKind.PAYSLIP) {
            if (dto.type !== TransactionType.INCOME) {
                throw new BadRequestException('Salário com holerite precisa ser uma entrada.');
            }
            items = await this.validateItems(userId, dto.items ?? [], null, dto.taxDependents ?? 0);
            amount = payslipExpected(
                items.map((i, index) => ({ ...i, id: String(index) })),
                new Map(),
                { dependents: dto.taxDependents ?? 0 },
            );
        } else {
            if (dto.items?.length) {
                throw new BadRequestException('Só o salário com holerite tem proventos e descontos.');
            }
            if (dto.amount === undefined) throw new BadRequestException('Informe o valor por mês.');
            amount = dto.amount;
        }

        const recurrence = await this.prisma.recurrence.create({
            data: {
                userId,
                type: dto.type,
                kind,
                description: dto.description.trim(),
                amount,
                // No holerite, o que varia são os itens (cada um com a sua média)
                variable: kind === RecurrenceKind.PAYSLIP ? false : (dto.variable ?? false),
                taxDependents: kind === RecurrenceKind.PAYSLIP ? (dto.taxDependents ?? 0) : 0,
                dayOfMonth: dto.dayOfMonth,
                startDate,
                endDate,
                accountId: dto.accountId,
                categoryId: dto.categoryId,
                items: {
                    create: items.map((item, index) => this.itemData(item, index)),
                },
            },
        });

        return this.findOne(userId, recurrence.id);
    }

    async update(userId: string, id: string, dto: UpdateRecurrenceDto) {
        const current = await this.findOwned(userId, id);

        if (dto.kind && dto.kind !== current.kind) {
            throw new BadRequestException('Não dá para trocar o tipo de uma conta fixa. Crie outra.');
        }

        const type = dto.type ?? current.type;
        const accountId = dto.accountId ?? current.accountId;
        const categoryId = dto.categoryId ?? current.categoryId;
        if (!categoryId) throw new BadRequestException('Escolha uma categoria.');
        if (isPayslip(current) && type !== TransactionType.INCOME) {
            throw new BadRequestException('Salário com holerite precisa ser uma entrada.');
        }
        if (!isPayslip(current) && dto.items?.length) {
            throw new BadRequestException('Só o salário com holerite tem proventos e descontos.');
        }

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

        // Holerite: o valor é o líquido esperado, recalculado quando os itens mudam
        let amount = isPayslip(current) ? undefined : dto.amount;
        let items: ItemInput[] | null = null;
        const taxDependents = isPayslip(current) ? (dto.taxDependents ?? current.taxDependents) : undefined;
        if (isPayslip(current) && dto.items) {
            items = await this.validateItems(userId, dto.items, current, taxDependents);
            amount = payslipExpected(
                items.map((i, index) => ({ ...i, id: i.id ?? `novo-${index}` })),
                new Map(),
                { dependents: taxDependents },
            );
        } else if (isPayslip(current) && dto.taxDependents !== undefined) {
            // Só mudaram os dependentes: o IRRF da tabela muda o líquido esperado
            amount = payslipExpected(current.items.map(toRule), new Map(), { dependents: taxDependents });
        }

        await this.prisma.$transaction(async (tx) => {
            await tx.recurrence.update({
                where: { id },
                data: {
                    type: dto.type,
                    description: dto.description?.trim(),
                    amount,
                    variable: isPayslip(current) ? undefined : dto.variable,
                    taxDependents,
                    dayOfMonth: dto.dayOfMonth,
                    startDate,
                    endDate,
                    accountId,
                    categoryId,
                    active: dto.active,
                },
            });

            if (items) {
                // Itens mantidos guardam o id: o histórico (média dos variáveis) continua valendo
                const kept = items.filter((i) => i.id).map((i) => i.id!);
                await tx.recurrenceItem.deleteMany({ where: { recurrenceId: id, id: { notIn: kept } } });
                for (const [index, item] of items.entries()) {
                    const data = this.itemData(item, index);
                    if (item.id) await tx.recurrenceItem.update({ where: { id: item.id }, data });
                    else await tx.recurrenceItem.create({ data: { ...data, recurrenceId: id } });
                }
            }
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
        const account = await this.accounts.findUsable(userId, accountId, { previous: recurrence.accountId });

        const { expected, averages } = await this.expectedAmounts(userId, [recurrence]);
        const today = todayDateOnly();
        const date =
            dto.date ?? (today.startsWith(dto.month) ? today : dueDateFor(dto.month, recurrence.dayOfMonth));

        const base = {
            userId,
            type: recurrence.type,
            description: recurrence.description,
            date: toDateOnly(date),
            paid: true,
            accountId,
            categoryId: recurrence.categoryId,
            recurrenceId: recurrence.id,
            referenceMonth: dto.month,
            // Conta fixa paga no cartão: grava a fatura (não muda se os dias do cartão mudarem)
            invoiceMonth: invoiceMonthForAccount(account, date),
        };

        try {
            if (isPayslip(recurrence)) {
                await this.receivePayslip(userId, recurrence, dto, averages, base, toDateOnly(date));
            } else {
                await this.prisma.transaction.create({
                    data: { ...base, amount: dto.amount ?? expected.get(id) ?? recurrence.amount },
                });
            }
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
            include: {
                debtPayment: { select: { id: true } },
                payslipLines: { where: { debtPaymentId: { not: null } }, select: { debtPaymentId: true } },
            },
        });
        if (!transaction) {
            throw new NotFoundException('Esta conta fixa não está marcada como paga neste mês.');
        }
        if (transaction.debtPayment) {
            throw new ConflictException('Este pagamento está ligado a uma dívida. Estorne pela tela de Dívidas.');
        }

        await this.prisma.$transaction(async (tx) => {
            // Holerite com consignado: a parcela descontada volta para a dívida junto
            for (const line of transaction.payslipLines) {
                await this.debtPayments.reversePayroll(tx, userId, line.debtPaymentId!);
            }
            await tx.transaction.delete({ where: { id: transaction.id } });
        });

        return this.findOne(userId, id, month);
    }

    // ─── Holerite ───────────────────────────────────────────────────────────
    /**
     * Recebe o salário: um lançamento com o líquido e o holerite do mês, linha por linha.
     * Desconto que paga uma dívida registra a parcela nela, sem lançamento próprio.
     * Tudo numa transação: ou o holerite inteiro é gravado, ou nada muda.
     */
    private async receivePayslip(
        userId: string,
        recurrence: RecurrenceWithRelations,
        dto: PayRecurrenceDto,
        averages: Map<string, number>,
        base: Omit<Prisma.TransactionUncheckedCreateInput, 'amount'>,
        date: Date,
    ) {
        const rules = recurrence.items.map(toRule);
        if (rules.length === 0) {
            throw new BadRequestException('Este holerite não tem proventos. Edite a conta fixa.');
        }

        const given = new Map((dto.lines ?? []).map((line) => [line.itemId, line.amount]));
        for (const itemId of given.keys()) {
            if (!rules.some((rule) => rule.id === itemId)) {
                throw new BadRequestException('Um item do holerite não existe mais. Recarregue a página.');
            }
        }

        const defaults = payslipDefaults(rules, averages, { dependents: recurrence.taxDependents, month: dto.month });
        const values = rules.map((rule) => ({
            rule,
            amount: roundMoney(given.get(rule.id) ?? defaults.get(rule.id) ?? 0),
        }));
        const totals = payslipTotals(values.map((v) => ({ kind: v.rule.kind, amount: v.amount })));
        if (totals.net <= 0) {
            throw new BadRequestException('O líquido precisa ser maior que zero. Confira os descontos.');
        }

        await this.prisma.$transaction(async (tx) => {
            const transaction = await tx.transaction.create({ data: { ...base, amount: totals.net } });

            for (const [index, value] of values.entries()) {
                const debtPaymentId =
                    value.rule.debtId && value.amount > 0
                        ? await this.debtPayments.registerPayroll(
                            tx,
                            userId,
                            value.rule.debtId,
                            new Prisma.Decimal(value.amount),
                            date,
                        )
                        : null;

                await tx.payslipLine.create({
                    data: {
                        transactionId: transaction.id,
                        recurrenceItemId: value.rule.id,
                        kind: value.rule.kind,
                        name: value.rule.name,
                        amount: value.amount,
                        sortOrder: index,
                        debtPaymentId,
                    },
                });
            }
        });
    }

    /**
     * Confere e normaliza os itens do holerite. Dívida ligada precisa ser do usuário, estar
     * ativa (ou já estar ligada a este holerite) e não ser descontada em outro holerite.
     */
    private async validateItems(
        userId: string,
        input: RecurrenceItemDto[],
        current: RecurrenceWithRelations | null,
        taxDependents = 0,
    ): Promise<ItemInput[]> {
        const items: ItemInput[] = input.map((i) => ({
            id: i.id,
            kind: i.kind,
            mode: i.mode,
            name: i.name.trim(),
            // PERCENT e a tabela (INSS/IRRF) não guardam valor: são calculados no mês
            amount:
                i.mode === PayslipItemMode.PERCENT || i.mode === PayslipItemMode.INSS || i.mode === PayslipItemMode.IRRF
                    ? null
                    : (i.amount ?? null),
            percent:
                i.mode === PayslipItemMode.PERCENT && i.percent != null
                    ? new Prisma.Decimal(i.percent).dividedBy(HUNDRED).toNumber()
                    : null,
            debtId: i.debtId ?? null,
            // Só provento fica fora da base; num desconto a marca não tem sentido
            taxFree: i.kind === PayslipItemKind.EARNING && (i.taxFree ?? false),
        }));

        const error = payslipItemsError(items, { dependents: taxDependents });
        if (error) throw new BadRequestException(error);

        const currentIds = new Set(current?.items.map((i) => i.id) ?? []);
        if (items.some((i) => i.id && !currentIds.has(i.id))) {
            throw new BadRequestException('Um item do holerite não existe mais. Recarregue a página.');
        }

        const previousDebtIds = new Set(current?.items.map((i) => i.debtId).filter(Boolean) ?? []);
        for (const item of items) {
            if (!item.debtId) continue;
            const debt = await this.prisma.debt.findFirst({
                where: { id: item.debtId, userId },
                select: { name: true, status: true },
            });
            if (!debt) throw new NotFoundException('Dívida não encontrada');
            if (debt.status !== DebtStatus.ACTIVE && !previousDebtIds.has(item.debtId)) {
                throw new BadRequestException(`A dívida "${debt.name}" não está ativa.`);
            }

            const elsewhere = await this.prisma.recurrenceItem.findFirst({
                where: { debtId: item.debtId, ...(current && { recurrenceId: { not: current.id } }) },
                select: { recurrence: { select: { description: true } } },
            });
            if (elsewhere) {
                throw new BadRequestException(
                    `A dívida "${debt.name}" já é descontada no holerite "${elsewhere.recurrence.description}".`,
                );
            }
        }

        return items;
    }

    private itemData(item: ItemInput, sortOrder: number) {
        return {
            kind: item.kind,
            mode: item.mode,
            name: item.name,
            amount: item.amount,
            percent: item.percent,
            debtId: item.debtId ?? null,
            taxFree: item.taxFree ?? false,
            sortOrder,
        };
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

        await this.accounts.findUsable(userId, accountId, { previous: previous?.accountId });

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

    /**
     * Valor esperado de cada conta fixa:
     * - comum de valor variável: média dos últimos 3 pagamentos;
     * - holerite: líquido pelos itens, com os variáveis pela média dos últimos 3 holerites.
     * averages: a média de cada item variável do holerite (id do item → valor).
     */
    private async expectedAmounts(
        userId: string,
        recurrences: { id: string; variable: boolean; kind: RecurrenceKind; taxDependents: number; items: RecurrenceItemRow[] }[],) {
        const expected = new Map<string, Prisma.Decimal>();
        const variableIds = recurrences.filter((r) => r.variable && !isPayslip(r)).map((r) => r.id);
        const variableItemIds = recurrences
            .filter(isPayslip)
            .flatMap((r) => r.items.filter((i) => i.mode === PayslipItemMode.VARIABLE).map((i) => i.id));

        const [history, lines] = await Promise.all([
            variableIds.length
                ? this.prisma.transaction.findMany({
                    where: { userId, recurrenceId: { in: variableIds }, referenceMonth: { not: null } },
                    select: { recurrenceId: true, amount: true },
                    orderBy: { referenceMonth: 'desc' },
                })
                : Promise.resolve([] as { recurrenceId: string | null; amount: Prisma.Decimal }[]),
            variableItemIds.length
                ? this.prisma.payslipLine.findMany({
                    where: { recurrenceItemId: { in: variableItemIds } },
                    select: { recurrenceItemId: true, amount: true },
                    orderBy: [{ transaction: { referenceMonth: 'desc' } }, { transaction: { date: 'desc' } }],
                })
                : Promise.resolve([] as { recurrenceItemId: string | null; amount: Prisma.Decimal }[]),
        ]);

        // Já vem do mais recente para o mais antigo: guarda os 3 primeiros de cada conta
        const lastThree = new Map<string, Prisma.Decimal[]>();
        for (const h of history) {
            const list = lastThree.get(h.recurrenceId!) ?? [];
            if (list.length < 3) list.push(h.amount);
            lastThree.set(h.recurrenceId!, list);
        }
        for (const [id, last] of lastThree) {
            const sum = last.reduce((total, amount) => total.plus(amount), ZERO);
            expected.set(id, sum.dividedBy(last.length).toDecimalPlaces(2));
        }

        const averages = payslipAverages(
            lines.map((l) => ({ recurrenceItemId: l.recurrenceItemId, amount: l.amount.toNumber() })),
        );
        for (const r of recurrences.filter(isPayslip)) {
            const rules = r.items.map(toRule);
            if (rules.length) {
                expected.set(r.id, new Prisma.Decimal(payslipExpected(rules, averages, { dependents: r.taxDependents })));
            }
        }

        return { expected, averages };
    }

    private async buildItems(userId: string, recurrences: RecurrenceWithRelations[], month: string) {
        const data = await this.loadOccurrenceData(userId, recurrences, [month]);
        return this.mapItems(recurrences, month, data);
    }

    /** Lançamentos das contas fixas nos meses pedidos e o valor esperado de cada uma. */
    private async loadOccurrenceData(userId: string, recurrences: RecurrenceWithRelations[], months: string[]) {
        const ids = recurrences.map((r) => r.id);

        const [transactions, { expected, averages }] = await Promise.all([
            ids.length && months.length
                ? this.prisma.transaction.findMany({
                    where: { userId, recurrenceId: { in: ids }, referenceMonth: { in: months } },
                    select: {
                        id: true,
                        amount: true,
                        date: true,
                        paid: true,
                        recurrenceId: true,
                        referenceMonth: true,
                        payslipLines: {
                            orderBy: { sortOrder: 'asc' },
                            select: { id: true, kind: true, name: true, amount: true, debtPaymentId: true },
                        },
                    },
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

        return { byOccurrence, expected, averages, today: todayDateOnly() };
    }

    private mapItems(
        recurrences: RecurrenceWithRelations[],
        month: string,
        { byOccurrence, expected, averages, today }: Awaited<ReturnType<RecurrencesService['loadOccurrenceData']>>,
    ) {
        return recurrences.map((r) => {
            const transaction = byOccurrence.get(`${r.id}|${month}`) ?? null;
            const applies = this.appliesTo(r, month);
            const dueDate = dueDateFor(month, r.dayOfMonth);
            const expectedAmount = expected.get(r.id) ?? r.amount;
            const payslip = isPayslip(r);
            const suggested = payslip
                ? payslipDefaults(r.items.map(toRule), averages, { dependents: r.taxDependents, month })
                : null;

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
                kind: r.kind,
                description: r.description,
                amount: r.amount.toFixed(2),
                variable: r.variable,
                taxDependents: r.taxDependents,
                expectedAmount: expectedAmount.toFixed(2),
                dayOfMonth: r.dayOfMonth,
                startDate: formatDateOnly(r.startDate),
                endDate: r.endDate ? formatDateOnly(r.endDate) : null,
                active: r.active,
                account: r.account,
                category: r.category,
                // Holerite: a composição e o valor sugerido de cada item neste mês
                items: payslip
                    ? r.items.map((i) => ({
                        id: i.id,
                        kind: i.kind,
                        mode: i.mode,
                        name: i.name,
                        amount: i.amount ? i.amount.toFixed(2) : null,
                        percent: i.percent ? i.percent.times(HUNDRED).toDecimalPlaces(2).toNumber() : null,
                        debt: i.debt,
                        taxFree: i.taxFree,
                        suggested: formatMoney(suggested?.get(i.id) ?? 0),
                    }))
                    : [],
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
                            payslip: this.payslipResponse(transaction.payslipLines),
                        }
                        : null,
                },
            };
        });
    }

    /** Holerite recebido: as linhas e os totais. null para conta fixa comum. */
    private payslipResponse(lines: MonthTransaction['payslipLines']) {
        if (!lines?.length) return null;
        const totals = payslipTotals(
            lines.map((l) => ({ kind: l.kind as 'EARNING' | 'DEDUCTION', amount: l.amount.toNumber() })),
        );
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