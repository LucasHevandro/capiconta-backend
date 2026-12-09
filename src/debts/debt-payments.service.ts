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
import { formatDateOnly, toDateOnly, todayDateOnly } from '../common/month';
import { invoiceMonthForAccount } from '../cards/invoice';
import { DebtsService, type DebtWithRelations } from './debts.service';
import {
    CreateDebtPaymentDto,
    PaymentPreviewQueryDto,
    RenegotiateDebtDto,
} from './dto/debt-payment.dto';

const ZERO = new Prisma.Decimal(0);

const CHANGED_MESSAGE =
    'A dívida mudou enquanto o pagamento era registrado (talvez um envio repetido). Confira o saldo e tente de novo.';

/** Entrada do acordo já validada, pronta para gravar. */
interface DownPaymentEntry {
    amount: Prisma.Decimal;
    balanceAfter: Prisma.Decimal;
    accountId: string;
    categoryId: string;
    date: Date;
    /** Fatura, se a entrada for paga no cartão */
    invoiceMonth: string | null;
}

const KIND_LABEL: Record<DebtPaymentKind, string> = {
    REGULAR: 'Parcela',
    EXTRA: 'Amortização',
    DOWN_PAYMENT: 'Entrada do acordo',
    PAYOFF: 'Quitação',
    ADJUSTMENT: 'Ajuste de saldo',
    PAYROLL: 'Desconto em folha',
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

        const account = await this.accounts.findUsable(userId, accountId);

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
                    invoiceMonth: invoiceMonthForAccount(account, formatDateOnly(date)),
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
        if (latest.kind === DebtPaymentKind.PAYROLL) {
            throw new ConflictException(
                'Esta parcela foi descontada no holerite. Para desfazer, desfaça o recebimento do salário em Contas fixas.',
            );
        }

        await this.prisma.$transaction(async (tx) => {
            await this.restoreBefore(tx, debt, latest);

            if (latest.transactionId) {
                // Apagar o lançamento apaga o pagamento (cascade) e libera a parcela do cronograma (SetNull)
                await tx.transaction.delete({ where: { id: latest.transactionId } });
            } else {
                // Ajuste de saldo: não tem lançamento, só o registro
                await tx.debtPayment.delete({ where: { id: latest.id } });
            }
        });

        return this.debts.findOne(userId, debtId);
    }

    // ─── Desconto em folha (salário com holerite) ────────────────────────────
    /**
     * Registra a parcela descontada no holerite, dentro da transação de quem recebe o
     * salário. Mesmo cálculo da parcela comum (juros do mês, abate o resto), mas sem
     * lançamento: o dinheiro não passa pela conta. Devolve o id do pagamento.
     */
    async registerPayroll(
        tx: Prisma.TransactionClient,
        userId: string,
        debtId: string,
        amount: Prisma.Decimal,
        date: Date,
    ) {
        const debt = await this.debts.findOwned(userId, debtId);
        if (debt.status !== DebtStatus.ACTIVE) {
            throw new BadRequestException(
                `A dívida "${debt.name}" não está ativa. Tire o desconto dela do holerite antes de receber.`,
            );
        }

        // Última parcela: se o desconto cobre saldo e juros, quita
        const paysAll = amount.gte(debt.currentBalance.plus(this.debts.monthlyInterest(debt)));
        const calc = this.calculate(
            debt,
            paysAll ? DebtPaymentKind.PAYOFF : DebtPaymentKind.REGULAR,
            amount.toNumber(),
        );
        const paysOff = calc.balanceAfter.lte(0);
        const decrementRemaining = (debt.remainingInstallments ?? 0) > 0;

        const locked = await tx.debt.updateMany({
            where: { id: debtId, updatedAt: debt.updatedAt },
            data: {
                currentBalance: calc.balanceAfter,
                ...(paysOff && { status: DebtStatus.PAID_OFF, paidOffAt: new Date() }),
                ...(decrementRemaining && { remainingInstallments: { decrement: 1 } }),
            },
        });
        if (locked.count === 0) throw new ConflictException(CHANGED_MESSAGE);

        const payment = await tx.debtPayment.create({
            data: {
                debtId,
                kind: DebtPaymentKind.PAYROLL,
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

        return payment.id;
    }

    /**
     * Desfaz a parcela descontada no holerite, quando o recebimento do salário é desfeito.
     * Só o pagamento mais recente da dívida volta, como no estorno comum.
     */
    async reversePayroll(tx: Prisma.TransactionClient, userId: string, paymentId: string) {
        const payment = await tx.debtPayment.findUnique({ where: { id: paymentId } });
        if (!payment) return; // já não existe: nada a devolver

        const debt = await this.debts.findOwned(userId, payment.debtId);
        if (debt.status === DebtStatus.RENEGOTIATED) {
            throw new ConflictException(
                `A dívida "${debt.name}" foi renegociada: a parcela descontada neste holerite ficou no histórico dela.`,
            );
        }

        const latest = await tx.debtPayment.findFirst({
            where: { debtId: debt.id },
            orderBy: { createdAt: 'desc' },
        });
        if (!latest || latest.id !== paymentId) {
            throw new ConflictException(
                `A dívida "${debt.name}" tem pagamentos depois deste holerite. Estorne-os em Dívidas antes de desfazer o recebimento.`,
            );
        }

        await this.restoreBefore(tx, debt, payment);
        await tx.debtPayment.delete({ where: { id: paymentId } });
    }

    /** Volta a dívida para o estado de antes do pagamento (saldo, situação e parcelas restantes). */
    private async restoreBefore(
        tx: Prisma.TransactionClient,
        debt: DebtWithRelations,
        payment: { kind: DebtPaymentKind; balanceAfter: Prisma.Decimal; principal: Prisma.Decimal },
    ) {
        const balanceBefore = payment.balanceAfter.plus(payment.principal);
        const incrementRemaining =
            (payment.kind === DebtPaymentKind.REGULAR || payment.kind === DebtPaymentKind.PAYROLL) &&
            debt.totalInstallments !== null &&
            debt.remainingInstallments !== null &&
            debt.remainingInstallments < debt.totalInstallments;

        // Mesma trava do registro: dois estornos ao mesmo tempo não restauram o saldo duas vezes
        const locked = await tx.debt.updateMany({
            where: { id: debt.id, updatedAt: debt.updatedAt },
            data: {
                currentBalance: balanceBefore,
                status: DebtStatus.ACTIVE,
                paidOffAt: null,
                ...(incrementRemaining && { remainingInstallments: { increment: 1 } }),
            },
        });
        if (locked.count === 0) throw new ConflictException(CHANGED_MESSAGE);
    }

    // ─── Renegociar ─────────────────────────────────────────────────────────
    /**
     * Fecha a dívida antiga, cria o acordo e registra a entrada numa única transação:
     * ou tudo acontece, ou nada muda. Tudo que pode dar errado é validado antes.
     */
    async renegotiate(userId: string, debtId: string, dto: RenegotiateDebtDto) {
        const old = await this.debts.findOwned(userId, debtId);
        this.assertActive(old);

        const { downPayment, ...agreement } = dto;
        const data = await this.debts.buildCreateData(userId, {
            ...agreement,
            name: agreement.name ?? `${old.name} (acordo)`,
            kind: agreement.kind ?? old.kind,
            creditor: agreement.creditor ?? old.creditor,
            accountId: agreement.accountId ?? old.accountId,
            categoryId: agreement.categoryId ?? old.categoryId,
        });

        // Entrada: mesma regra do pagamento, conferida antes de gravar qualquer coisa
        let entry: DownPaymentEntry | null = null;
        if (downPayment) {
            const amount = new Prisma.Decimal(downPayment.amount);
            const balanceAfter = new Prisma.Decimal(agreement.currentBalance).minus(amount);
            if (balanceAfter.lt(0)) {
                throw new BadRequestException(
                    `A entrada é maior que o valor do acordo (R$ ${new Prisma.Decimal(agreement.currentBalance).toFixed(2)}).`,
                );
            }

            const accountId = downPayment.accountId ?? data.accountId;
            if (!accountId) throw new BadRequestException('Escolha a conta usada na entrada.');

            const account = await this.accounts.findUsable(userId, accountId);

            if (!data.categoryId) {
                throw new BadRequestException(
                    'Defina a categoria dos pagamentos do acordo (ex.: Dívidas) para registrar a entrada.',
                );
            }

            const date = downPayment.date ?? todayDateOnly();
            entry = {
                amount,
                balanceAfter,
                accountId,
                categoryId: data.categoryId,
                date: toDateOnly(date),
                invoiceMonth: invoiceMonthForAccount(account, date),
            };
        }

        const createdId = await this.prisma.$transaction(async (tx) => {
            // A antiga só fecha se ninguém mexeu nela desde a leitura (envio duplo, outra aba)
            const closed = await tx.debt.updateMany({
                where: { id: old.id, updatedAt: old.updatedAt, status: DebtStatus.ACTIVE },
                data: { status: DebtStatus.RENEGOTIATED },
            });
            if (closed.count === 0) throw new ConflictException(CHANGED_MESSAGE);

            const created = await tx.debt.create({
                data: {
                    ...data,
                    renegotiatedFromId: old.id,
                    ...(entry && {
                        currentBalance: entry.balanceAfter,
                        ...(entry.balanceAfter.lte(0) && { status: DebtStatus.PAID_OFF, paidOffAt: new Date() }),
                    }),
                },
            });

            if (entry) {
                const transaction = await tx.transaction.create({
                    data: {
                        userId,
                        type: TransactionType.EXPENSE,
                        amount: entry.amount,
                        description: `${KIND_LABEL.DOWN_PAYMENT} · ${created.name}`,
                        date: entry.date,
                        paid: true,
                        accountId: entry.accountId,
                        categoryId: entry.categoryId,
                        invoiceMonth: entry.invoiceMonth,
                    },
                });
                await tx.debtPayment.create({
                    data: {
                        debtId: created.id,
                        transactionId: transaction.id,
                        kind: DebtPaymentKind.DOWN_PAYMENT,
                        amount: entry.amount,
                        interest: ZERO,
                        principal: entry.amount,
                        balanceAfter: entry.balanceAfter,
                        paidAt: entry.date,
                    },
                });
            }

            return created.id;
        });

        return this.debts.findOne(userId, createdId);
    }

    // ─── Cálculo ────────────────────────────────────────────────────────────
    private calculate(
        debt: DebtWithRelations,
        kind: DebtPaymentKind,
        amountInput?: number,
        interestInput?: number,
    ) {
        if (kind === DebtPaymentKind.ADJUSTMENT) {
            throw new BadRequestException('Para ajustar o saldo, edite a dívida e informe o saldo pelo extrato.');
        }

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