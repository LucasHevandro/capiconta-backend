import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountsService } from '../accounts/accounts.service';
import {
    DebtPaymentKind,
    DebtStatus,
    Prisma,
    TransactionType,
} from '../generated/prisma/client';
import { toDateOnly, todayDateOnly } from '../common/month';
import { DebtsService, type DebtWithRelations } from './debts.service';
import {
    CreateDebtPaymentDto,
    PaymentPreviewQueryDto,
    RenegotiateDebtDto,
} from './dto/debt-payment.dto';

const ZERO = new Prisma.Decimal(0);

const CHANGED_MESSAGE =
    'A dívida mudou enquanto o pagamento era registrado (talvez um envio repetido). Confira o saldo e tente de novo.';

const KIND_LABEL: Record<DebtPaymentKind, string> = {
    REGULAR: 'Parcela',
    EXTRA: 'Amortização',
    DOWN_PAYMENT: 'Entrada do acordo',
    PAYOFF: 'Quitação',
};

@Injectable()
export class DebtPaymentsService {
    constructor(
        private prisma: PrismaService,
        private debts: DebtsService,
        private accounts: AccountsService,
    ) { }

    // ─── Prévia (o formulário mostra antes de confirmar) ────────────────────
    async preview(userId: string, debtId: string, query: PaymentPreviewQueryDto) {
        const debt = await this.debts.findOwned(userId, debtId);
        this.assertActive(debt);
        const calc = this.calculate(debt, query.kind, query.amount, query.interest);

        return {
            kind: query.kind,
            amount: calc.amount.toFixed(2),
            interest: calc.interest.toFixed(2),
            principal: calc.principal.toFixed(2),
            balanceBefore: debt.currentBalance.toFixed(2),
            balanceAfter: calc.balanceAfter.toFixed(2),
            installmentNumber: calc.number,
            paysOff: calc.balanceAfter.lte(0),
            /** false = o pagamento nem cobre os juros: a dívida cresce */
            coversInterest: calc.principal.gte(0),
        };
    }

    // ─── Registrar pagamento ────────────────────────────────────────────────
    async register(userId: string, debtId: string, dto: CreateDebtPaymentDto) {
        const debt = await this.debts.findOwned(userId, debtId);
        this.assertActive(debt);

        const calc = this.calculate(debt, dto.kind, dto.amount, dto.interest);

        const accountId = dto.accountId ?? debt.accountId;
        if (!accountId) {
            throw new BadRequestException('Escolha a conta usada no pagamento.');
        }
        const account = await this.accounts.findOwned(userId, accountId);
        if (account.archived) {
            throw new BadRequestException(`A conta "${account.name}" está arquivada.`);
        }
        if (!debt.categoryId) {
            throw new BadRequestException(
                'Defina a categoria dos pagamentos desta dívida (ex.: Dívidas) antes de pagar.',
            );
        }

        const date = toDateOnly(dto.date ?? todayDateOnly());
        const paysOff = calc.balanceAfter.lte(0);
        const description = this.describe(debt, dto.kind, calc.number);
        const decrementRemaining =
            dto.kind === DebtPaymentKind.REGULAR && (debt.remainingInstallments ?? 0) > 0;

        await this.prisma.$transaction(async (tx) => {
            // Trava otimista: o cálculo acima usou o saldo lido no início da requisição.
            // Se a dívida mudou desde então (envio duplo, outra aba), nada é gravado.
            const locked = await tx.debt.updateMany({
                where: { id: debtId, updatedAt: debt.updatedAt },
                data: {
                    currentBalance: calc.balanceAfter,
                    ...(paysOff && { status: DebtStatus.PAID_OFF, paidOffAt: new Date() }),
                    ...(decrementRemaining && { remainingInstallments: { decrement: 1 } }),
                },
            });
            if (locked.count === 0) throw new ConflictException(CHANGED_MESSAGE);

            const transaction = await tx.transaction.create({
                data: {
                    userId,
                    type: TransactionType.EXPENSE,
                    amount: calc.amount,
                    description,
                    date,
                    paid: true,
                    accountId,
                    categoryId: debt.categoryId,
                },
            });

            const payment = await tx.debtPayment.create({
                data: {
                    debtId,
                    transactionId: transaction.id,
                    kind: dto.kind,
                    amount: calc.amount,
                    interest: calc.interest,
                    principal: calc.principal,
                    balanceAfter: calc.balanceAfter,
                    paidAt: date,
                },
            });

            if (calc.scheduleItemId) {
                await tx.debtInstallment.update({
                    where: { id: calc.scheduleItemId },
                    data: { paymentId: payment.id },
                });
            }
        });

        return this.debts.findOne(userId, debtId);
    }

    // ─── Estornar (só o mais recente) ───────────────────────────────────────
    async reverse(userId: string, debtId: string, paymentId: string) {
        const debt = await this.debts.findOwned(userId, debtId);

        if (debt.status === DebtStatus.RENEGOTIATED) {
            throw new ConflictException(
                'Esta dívida foi renegociada: os pagamentos dela ficam como histórico.',
            );
        }

        const latest = await this.prisma.debtPayment.findFirst({
            where: { debtId },
            orderBy: { createdAt: 'desc' },
        });

        if (!debt.payments.some((p) => p.id === paymentId)) {
            throw new NotFoundException('Pagamento não encontrado');
        }
        if (!latest || latest.id !== paymentId) {
            throw new ConflictException(
                'Só dá para estornar o pagamento mais recente. Estorne os posteriores primeiro.',
            );
        }

        const balanceBefore = latest.balanceAfter.plus(latest.principal);
        const incrementRemaining =
            latest.kind === DebtPaymentKind.REGULAR &&
            debt.totalInstallments !== null &&
            debt.remainingInstallments !== null &&
            debt.remainingInstallments < debt.totalInstallments;

        await this.prisma.$transaction(async (tx) => {
            // Mesma trava do registro: dois estornos ao mesmo tempo não restauram o saldo duas vezes
            const locked = await tx.debt.updateMany({
                where: { id: debtId, updatedAt: debt.updatedAt },
                data: {
                    currentBalance: balanceBefore,
                    status: DebtStatus.ACTIVE,
                    paidOffAt: null,
                    ...(incrementRemaining && { remainingInstallments: { increment: 1 } }),
                },
            });
            if (locked.count === 0) throw new ConflictException(CHANGED_MESSAGE);

            // Apagar o lançamento apaga o pagamento (cascade) e libera a parcela do cronograma (SetNull)
            await tx.transaction.delete({ where: { id: latest.transactionId } });
        });

        return this.debts.findOne(userId, debtId);
    }

    // ─── Renegociar ─────────────────────────────────────────────────────────
    async renegotiate(userId: string, debtId: string, dto: RenegotiateDebtDto) {
        const old = await this.debts.findOwned(userId, debtId);
        this.assertActive(old);

        const { downPayment, ...agreement } = dto;

        const created = await this.debts.create(userId, {
            ...agreement,
            name: agreement.name ?? `${old.name} (acordo)`,
            kind: agreement.kind ?? old.kind,
            creditor: agreement.creditor ?? old.creditor,
            accountId: agreement.accountId ?? old.accountId,
            categoryId: agreement.categoryId ?? old.categoryId,
        });

        try {
            await this.prisma.$transaction([
                this.prisma.debt.update({
                    where: { id: created.id },
                    data: { renegotiatedFromId: old.id },
                }),
                this.prisma.debt.update({
                    where: { id: old.id },
                    data: { status: DebtStatus.RENEGOTIATED },
                }),
            ]);
        } catch (error) {
            // Desfaz o acordo criado se não deu para ligar as duas dívidas
            await this.prisma.debt.delete({ where: { id: created.id } });
            throw error;
        }

        if (downPayment) {
            return this.register(userId, created.id, {
                kind: DebtPaymentKind.DOWN_PAYMENT,
                amount: downPayment.amount,
                date: downPayment.date,
                accountId: downPayment.accountId,
            });
        }

        return this.debts.findOne(userId, created.id);
    }

    // ─── Cálculo ────────────────────────────────────────────────────────────
    private calculate(
        debt: DebtWithRelations,
        kind: DebtPaymentKind,
        amountInput?: number,
        interestInput?: number,
    ) {
        const balance = debt.currentBalance;
        const next = this.debts.nextDue(debt);
        const scheduleItem =
            kind === DebtPaymentKind.REGULAR
                ? (debt.installments.find((i) => !i.paymentId) ?? null)
                : null;

        let amount: Prisma.Decimal;
        if (amountInput !== undefined) amount = new Prisma.Decimal(amountInput);
        else if (kind === DebtPaymentKind.REGULAR && next) amount = new Prisma.Decimal(next.amount);
        else if (kind === DebtPaymentKind.PAYOFF) amount = balance;
        else throw new BadRequestException('Informe o valor do pagamento.');

        if (amount.lte(0)) throw new BadRequestException('O valor precisa ser maior que zero.');

        let interest: Prisma.Decimal;
        let principal: Prisma.Decimal;
        let balanceAfter: Prisma.Decimal;

        if (kind === DebtPaymentKind.PAYOFF) {
            // Quitação: zera o saldo; a diferença é juros (ou desconto, se negativa)
            principal = balance;
            interest = amount.minus(balance);
            balanceAfter = ZERO;
        } else {
            interest =
                interestInput !== undefined
                    ? new Prisma.Decimal(interestInput)
                    : kind === DebtPaymentKind.REGULAR
                        ? this.debts.monthlyInterest(debt)
                        : ZERO;
            principal = amount.minus(interest);
            balanceAfter = balance.minus(principal);

            if (balanceAfter.lt(0)) {
                throw new BadRequestException(
                    `Esse valor abate mais que o saldo devedor (R$ ${balance.toFixed(2)}). Para quitar, use o tipo Quitação.`,
                );
            }
        }

        return {
            amount,
            interest,
            principal,
            balanceAfter,
            scheduleItemId: scheduleItem?.id ?? null,
            number: kind === DebtPaymentKind.REGULAR ? (scheduleItem?.number ?? next?.number ?? null) : null,
        };
    }

    private describe(debt: DebtWithRelations, kind: DebtPaymentKind, number: number | null) {
        const total = debt.installments.length || debt.totalInstallments;
        const label =
            kind === DebtPaymentKind.REGULAR && number
                ? `${KIND_LABEL.REGULAR} ${number}${total ? `/${total}` : ''}`
                : KIND_LABEL[kind];
        return `${label} · ${debt.name}`;
    }

    private assertActive(debt: DebtWithRelations) {
        if (debt.status === DebtStatus.PAID_OFF) {
            throw new BadRequestException('Esta dívida já está quitada.');
        }
        if (debt.status === DebtStatus.RENEGOTIATED) {
            throw new BadRequestException('Esta dívida foi renegociada. Use o acordo novo.');
        }
    }
}