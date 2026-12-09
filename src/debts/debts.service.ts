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
    DebtPaymentKind,
    DebtStatus,
    RecurrenceKind,
    Prisma,
} from '../generated/prisma/client';
import {
    currentMonth,
    dueDateFor,
    formatDateOnly,
    shiftMonth,
    toDateOnly,
    todayDateOnly,
} from '../common/month';
import { CreateDebtDto, InstallmentInputDto } from './dto/create-debt.dto';
import { UpdateDebtDto } from './dto/update-debt.dto';

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);

export const DEBT_INCLUDE = {
    account: { select: { id: true, name: true } },
    category: { select: { id: true, name: true, color: true } },
    renegotiatedFrom: { select: { id: true, name: true } },
    renegotiatedInto: { select: { id: true, name: true } },
    installments: {
        orderBy: { number: 'asc' },
        select: { id: true, number: true, dueDate: true, amount: true, paymentId: true },
    },
    payments: {
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        select: {
            id: true,
            kind: true,
            amount: true,
            interest: true,
            principal: true,
            balanceAfter: true,
            paidAt: true,
            transactionId: true,
        },
    },
    // Consignado: o holerite (conta fixa ativa) que desconta a parcela em folha
    payrollItems: {
        where: { recurrence: { active: true, kind: RecurrenceKind.PAYSLIP } },
        select: { recurrence: { select: { id: true, description: true } } },
    },
} satisfies Prisma.DebtInclude;

export type DebtWithRelations = Prisma.DebtGetPayload<{ include: typeof DEBT_INCLUDE }>;

@Injectable()
export class DebtsService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private categories: CategoriesService,
    ) { }

    // ─── Listagem ───────────────────────────────────────────────────────────
    async findAll(userId: string, includeClosed = false) {
        const debts = await this.prisma.debt.findMany({
            where: { userId, ...(includeClosed ? {} : { status: DebtStatus.ACTIVE }) },
            include: DEBT_INCLUDE,
            // Ativas primeiro; entre elas, juros mais alto primeiro
            orderBy: [{ status: 'asc' }, { monthlyRate: 'desc' }, { currentBalance: 'desc' }],
        });

        const active = debts.filter((d) => d.status === DebtStatus.ACTIVE);
        const sum = (values: Prisma.Decimal[]) => values.reduce((t, v) => t.plus(v), ZERO);

        return {
            summary: {
                activeCount: active.length,
                totalBalance: sum(active.map((d) => d.currentBalance)).toFixed(2),
                monthlyInstallments: sum(
                    active.map((d) => {
                        const next = this.nextDue(d);
                        return next ? new Prisma.Decimal(next.amount) : ZERO;
                    }),
                ).toFixed(2),
                monthlyInterest: sum(active.map((d) => this.monthlyInterest(d))).toFixed(2),
            },
            items: debts.map((d) => this.toResponse(d)),
        };
    }

    async findOne(userId: string, id: string) {
        const debt = await this.findOwned(userId, id);
        return this.toResponse(debt, true);
    }

    // ─── CRUD ───────────────────────────────────────────────────────────────
    async create(userId: string, dto: CreateDebtDto) {
        const data = await this.buildCreateData(userId, dto);
        const debt = await this.prisma.debt.create({ data });
        return this.findOne(userId, debt.id);
    }

    /**
     * Dados de uma dívida nova, com conta, categoria e cronograma já validados.
     * Separado do create para a renegociação criar o acordo dentro da própria transação.
     */
    async buildCreateData(userId: string, dto: CreateDebtDto): Promise<Prisma.DebtUncheckedCreateInput> {
        const accountId = await this.resolveAccount(userId, dto.accountId);
        const categoryId = await this.resolveCategory(userId, dto.categoryId);
        const schedule = this.normalizeSchedule(dto.installments ?? []);

        const installmentAmount = dto.installmentAmount ?? schedule[0]?.amount;
        if (installmentAmount === undefined) {
            throw new BadRequestException('Informe o valor da parcela (ou o pagamento mínimo).');
        }

        return {
            userId,
            name: dto.name.trim(),
            kind: dto.kind,
            creditor: dto.creditor?.trim() || null,
            currentBalance: dto.currentBalance,
            originalAmount: dto.originalAmount ?? dto.currentBalance,
            monthlyRate: this.percentToRate(dto.monthlyRate),
            installmentAmount,
            totalInstallments: dto.totalInstallments ?? (schedule.length || null),
            remainingInstallments: dto.remainingInstallments ?? (schedule.length || null),
            dueDay: dto.dueDay,
            startDate: dto.startDate ? toDateOnly(dto.startDate) : null,
            firstDueDate: dto.firstDueDate ? toDateOnly(dto.firstDueDate) : null,
            notes: dto.notes?.trim() || null,
            accountId,
            categoryId,
            installments: schedule.length ? { create: schedule } : undefined,
        };
    }

    async update(userId: string, id: string, dto: UpdateDebtDto) {
        const debt = await this.findOwned(userId, id);

        const accountId =
            dto.accountId === undefined ? undefined : await this.resolveAccount(userId, dto.accountId);
        const categoryId =
            dto.categoryId === undefined
                ? undefined
                : dto.categoryId === null
                    ? null
                    : await this.resolveCategory(userId, dto.categoryId);

        const optionalDate = (value: string | null | undefined) =>
            value === undefined ? undefined : value ? toDateOnly(value) : null;

        const data = {
            name: dto.name?.trim(),
            kind: dto.kind,
            creditor: dto.creditor === undefined ? undefined : dto.creditor?.trim() || null,
            originalAmount: dto.originalAmount,
            monthlyRate: dto.monthlyRate === undefined ? undefined : this.percentToRate(dto.monthlyRate),
            installmentAmount: dto.installmentAmount,
            totalInstallments: dto.totalInstallments,
            remainingInstallments: dto.remainingInstallments,
            dueDay: dto.dueDay,
            startDate: optionalDate(dto.startDate),
            firstDueDate: optionalDate(dto.firstDueDate),
            notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
            accountId,
            categoryId,
        } satisfies Prisma.DebtUncheckedUpdateManyInput;

        const newBalance =
            dto.currentBalance === undefined ? null : new Prisma.Decimal(dto.currentBalance);

        // Saldo igual (o formulário reenvia tudo) ou dívida sem pagamentos, em que o saldo
        // é só o ponto de partida: grava direto
        if (newBalance === null || newBalance.eq(debt.currentBalance) || debt.payments.length === 0) {
            await this.prisma.debt.update({
                where: { id },
                data: { ...data, currentBalance: newBalance ?? undefined },
            });
            return this.findOne(userId, id);
        }

        // Com pagamentos, sobrescrever o saldo quebraria o histórico (o estorno devolve o
        // saldo de antes do pagamento). A diferença vira um ajuste registrado no histórico.
        if (debt.status !== DebtStatus.ACTIVE) {
            throw new BadRequestException(
                'O saldo de uma dívida quitada ou renegociada não muda. Estorne o último pagamento para reabrir.',
            );
        }
        const paysOff = newBalance.lte(0);

        await this.prisma.$transaction(async (tx) => {
            const locked = await tx.debt.updateMany({
                where: { id, updatedAt: debt.updatedAt },
                data: {
                    ...data,
                    currentBalance: newBalance,
                    ...(paysOff && { status: DebtStatus.PAID_OFF, paidOffAt: new Date() }),
                },
            });
            if (locked.count === 0) {
                throw new ConflictException('A dívida mudou enquanto era editada. Recarregue e tente de novo.');
            }

            await tx.debtPayment.create({
                data: {
                    debtId: id,
                    kind: DebtPaymentKind.ADJUSTMENT,
                    amount: ZERO,
                    interest: ZERO,
                    // positivo = saldo baixou; negativo = saldo subiu
                    principal: debt.currentBalance.minus(newBalance),
                    balanceAfter: newBalance,
                    paidAt: toDateOnly(todayDateOnly()),
                },
            });
        });

        return this.findOne(userId, id);
    }

    /** Substitui as parcelas ainda não pagas do cronograma. */
    async replaceInstallments(userId: string, id: string, items: InstallmentInputDto[]) {
        const debt = await this.findOwned(userId, id);

        const paid = debt.installments.filter((i) => i.paymentId);
        const paidNumbers = new Set(paid.map((i) => i.number));
        const nextNumber = paid.reduce((max, i) => Math.max(max, i.number), 0) + 1;
        const schedule = this.normalizeSchedule(items, nextNumber);

        const clash = schedule.find((i) => paidNumbers.has(i.number));
        if (clash) {
            throw new BadRequestException(`A parcela ${clash.number} já foi paga e não pode ser substituída.`);
        }

        // Total = parcelas antes da primeira pendente + as pendentes. Cobre a dívida que
        // ganha cronograma depois de já ter parcelas pagas sem cronograma (ex.: começa na 4ª).
        const firstNumber = schedule[0]?.number ?? nextNumber;
        const totalInstallments = schedule.length ? firstNumber - 1 + schedule.length : paid.length || null;

        await this.prisma.$transaction([
            this.prisma.debtInstallment.deleteMany({ where: { debtId: id, paymentId: null } }),
            this.prisma.debtInstallment.createMany({
                data: schedule.map((i) => ({ ...i, debtId: id })),
            }),
            this.prisma.debt.update({
                where: { id },
                data: {
                    totalInstallments,
                    remainingInstallments: schedule.length || null,
                    ...(schedule[0] && { installmentAmount: schedule[0].amount }),
                },
            }),
        ]);

        return this.findOne(userId, id);
    }

    async remove(userId: string, id: string) {
        const debt = await this.findOwned(userId, id);

        if (debt.payments.length > 0) {
            throw new ConflictException(
                'Esta dívida tem pagamentos registrados. Estorne os pagamentos antes de excluir.',
            );
        }
        if (debt.renegotiatedInto) {
            throw new ConflictException('Esta dívida foi renegociada. Exclua primeiro o acordo novo.');
        }

        await this.prisma.debt.delete({ where: { id } });
    }

    // ─── Helpers (públicos para o fluxo de pagamentos da parte b) ───────────
    async findOwned(userId: string, id: string): Promise<DebtWithRelations> {
        const debt = await this.prisma.debt.findFirst({
            where: { id, userId },
            include: DEBT_INCLUDE,
        });
        if (!debt) throw new NotFoundException('Dívida não encontrada');
        return debt;
    }

    /** Juros de um mês sobre o saldo atual. */
    monthlyInterest(debt: { currentBalance: Prisma.Decimal; monthlyRate: Prisma.Decimal }) {
        return debt.currentBalance.times(debt.monthlyRate).toDecimalPlaces(2);
    }

    /**
     * Próxima parcela a vencer.
     * Com cronograma: a primeira não paga. Sem cronograma: vencimento deste mês
     * (ou do próximo, se a parcela do mês já foi paga), respeitando a carência.
     */
    nextDue(debt: DebtWithRelations): { date: string; amount: string; number: number | null } | null {
        if (debt.status !== DebtStatus.ACTIVE || debt.currentBalance.lte(0)) return null;

        if (debt.installments.length > 0) {
            const next = debt.installments.find((i) => !i.paymentId);
            return next
                ? { date: formatDateOnly(next.dueDate), amount: next.amount.toFixed(2), number: next.number }
                : null;
        }

        let month = currentMonth();
        const lastRegular = debt.payments.find((p) => p.kind === DebtPaymentKind.REGULAR);
        if (lastRegular && formatDateOnly(lastRegular.paidAt).slice(0, 7) >= month) {
            month = shiftMonth(month, 1);
        }

        let date = dueDateFor(month, debt.dueDay);
        if (debt.firstDueDate) {
            const first = formatDateOnly(debt.firstDueDate);
            if (date < first) date = first;
        }

        const number =
            debt.totalInstallments && debt.remainingInstallments !== null
                ? debt.totalInstallments - debt.remainingInstallments + 1
                : null;

        return { date, amount: debt.installmentAmount.toFixed(2), number };
    }

    /**
     * Holerite que desconta a parcela em folha, se houver. A parcela dessa dívida já
     * sai do salário: não é conta a pagar nem saída à parte na previsão.
     */
    payrollOf(debt: Pick<DebtWithRelations, 'payrollItems'>) {
        return debt.payrollItems[0]?.recurrence ?? null;
    }

    private toResponse(debt: DebtWithRelations, detailed = false) {
        const interest = this.monthlyInterest(debt);
        const next = this.nextDue(debt);
        const reference = debt.originalAmount;
        const progress =
            reference && reference.gt(0)
                ? Math.max(0, Math.min(1, 1 - debt.currentBalance.dividedBy(reference).toNumber()))
                : null;
        // Ajuste de saldo não é pagamento
        const lastPaid = debt.payments.find((p) => p.kind !== DebtPaymentKind.ADJUSTMENT);
        const paidInstallments =
            debt.installments.length > 0
                ? debt.installments.filter((i) => i.paymentId).length
                : debt.totalInstallments && debt.remainingInstallments !== null
                    ? debt.totalInstallments - debt.remainingInstallments
                    : null;

        const base = {
            id: debt.id,
            name: debt.name,
            kind: debt.kind,
            creditor: debt.creditor,
            status: debt.status,
            currentBalance: debt.currentBalance.toFixed(2),
            originalAmount: debt.originalAmount?.toFixed(2) ?? null,
            monthlyRate: debt.monthlyRate.times(HUNDRED).toFixed(2),
            annualRate: debt.monthlyRate.plus(1).pow(12).minus(1).times(HUNDRED).toFixed(1),
            installmentAmount: debt.installmentAmount.toFixed(2),
            totalInstallments: debt.totalInstallments,
            remainingInstallments: debt.remainingInstallments,
            paidInstallments,
            dueDay: debt.dueDay,
            startDate: debt.startDate ? formatDateOnly(debt.startDate) : null,
            firstDueDate: debt.firstDueDate ? formatDateOnly(debt.firstDueDate) : null,
            paidOffAt: debt.paidOffAt,
            notes: debt.notes,
            account: debt.account,
            category: debt.category,
            renegotiatedFrom: debt.renegotiatedFrom,
            renegotiatedInto: debt.renegotiatedInto,
            progress,
            monthlyInterest: interest.toFixed(2),
            coversInterest: debt.installmentAmount.gte(interest),
            nextDue: next,
            hasSchedule: debt.installments.length > 0,
            paymentsCount: debt.payments.length,
            lastPaymentAt: lastPaid ? formatDateOnly(lastPaid.paidAt) : null,
            /** Descontada em folha: o holerite que paga a parcela ({ id, description }) */
            payroll: this.payrollOf(debt),
        };

        if (!detailed) return base;

        return {
            ...base,
            installments: debt.installments.map((i) => ({
                id: i.id,
                number: i.number,
                dueDate: formatDateOnly(i.dueDate),
                amount: i.amount.toFixed(2),
                paid: Boolean(i.paymentId),
            })),
            payments: debt.payments.map((p) => ({
                id: p.id,
                kind: p.kind,
                amount: p.amount.toFixed(2),
                interest: p.interest.toFixed(2),
                principal: p.principal.toFixed(2),
                balanceAfter: p.balanceAfter.toFixed(2),
                paidAt: formatDateOnly(p.paidAt),
                transactionId: p.transactionId,
            })),
        };
    }

    private percentToRate(percent: number) {
        return new Prisma.Decimal(percent).dividedBy(HUNDRED);
    }

    private async resolveAccount(userId: string, accountId?: string | null) {
        if (!accountId) return null;
        return (await this.accounts.findUsable(userId, accountId)).id;
    }

    /** Categoria escolhida (de saída) ou, se não vier, a categoria padrão "Dívidas". */
    private async resolveCategory(userId: string, categoryId?: string | null) {
        if (categoryId) {
            const category = await this.categories.findOwned(userId, categoryId);
            if (category.kind !== CategoryKind.EXPENSE) {
                throw new BadRequestException('Use uma categoria de saída.');
            }
            return category.id;
        }

        const fallback = await this.prisma.category.findFirst({
            where: { userId, kind: CategoryKind.EXPENSE, name: 'Dívidas', archived: false },
            select: { id: true },
        });
        return fallback?.id ?? null;
    }

    private normalizeSchedule(items: InstallmentInputDto[], startAt = 1) {
        const schedule = items.map((item, index) => ({
            number: item.number ?? startAt + index,
            dueDate: toDateOnly(item.dueDate),
            amount: new Prisma.Decimal(item.amount),
        }));

        const numbers = new Set<number>();
        for (const item of schedule) {
            if (numbers.has(item.number)) {
                throw new BadRequestException(`A parcela ${item.number} aparece duas vezes no cronograma.`);
            }
            numbers.add(item.number);
        }

        return schedule.sort((a, b) => a.number - b.number);
    }
}