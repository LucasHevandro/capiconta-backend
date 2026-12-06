import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AccountType, Prisma, TransactionType } from '../generated/prisma/client';
import { MONTH_REGEX, formatDateOnly, toDateOnly, todayDateOnly } from '../common/month';
import { carriedCreditCents, cardCycle, closingDateFor, dueDateForInvoice, invoiceMonthFor } from './invoice';
import { CreateCardDto } from './dto/create-card.dto';
import { UpdateCardDto } from './dto/update-card.dto';
import { PayInvoiceDto } from './dto/pay-invoice.dto';

const ZERO = new Prisma.Decimal(0);
const EPSILON = new Prisma.Decimal('0.005');

const CARD_INCLUDE = {
    paymentAccount: { select: { id: true, name: true } },
} satisfies Prisma.AccountInclude;

type CardRow = Prisma.AccountGetPayload<{ include: typeof CARD_INCLUDE }>;

const MOVEMENT_INCLUDE = {
    account: { select: { id: true, name: true } },
    category: { select: { id: true, name: true, color: true } },
} satisfies Prisma.TransactionInclude;

type MovementRow = Prisma.TransactionGetPayload<{ include: typeof MOVEMENT_INCLUDE }>;

/** CHARGE = compra, CREDIT = estorno/crédito no cartão, PAYMENT = pagamento de fatura */
interface Movement {
    kind: 'CHARGE' | 'CREDIT' | 'PAYMENT';
    invoiceMonth: string;
    row: MovementRow;
}

export type InvoiceStatus = 'OPEN' | 'CLOSED' | 'PARTIAL' | 'PAID' | 'OVERDUE';

@Injectable()
export class CardsService {
    constructor(private prisma: PrismaService) { }

    // ─── Cartões ────────────────────────────────────────────────────────────
    async findAll(userId: string, includeArchived = false) {
        const cards = await this.prisma.account.findMany({
            where: {
                userId,
                type: AccountType.CREDIT_CARD,
                ...(includeArchived ? {} : { archived: false }),
            },
            include: CARD_INCLUDE,
            orderBy: [{ archived: 'asc' }, { createdAt: 'asc' }],
        });
        const movements = await this.loadMovements(userId, cards);
        const today = todayDateOnly();
        return cards.map((c) => this.toResponse(c, movements.get(c.id) ?? [], today));
    }

    async findOne(userId: string, id: string) {
        const card = await this.findCard(userId, id);
        const movements = await this.loadMovements(userId, [card]);
        return this.toResponse(card, movements.get(id) ?? [], todayDateOnly());
    }

    async create(userId: string, dto: CreateCardDto) {
        const paymentAccountId = await this.resolvePaymentAccount(userId, dto.paymentAccountId);
        const card = await this.prisma.account.create({
            data: {
                userId,
                name: dto.name.trim(),
                type: AccountType.CREDIT_CARD,
                initialBalance: 0,
                creditLimit: dto.creditLimit,
                closingDay: dto.closingDay,
                dueDay: dto.dueDay,
                paymentAccountId,
                color: dto.color ?? null,
            },
            include: CARD_INCLUDE,
        });
        return this.toResponse(card, [], todayDateOnly());
    }

    async update(userId: string, id: string, dto: UpdateCardDto) {
        const card = await this.findCard(userId, id);
        const paymentAccountId =
            dto.paymentAccountId === undefined
                ? undefined
                : await this.resolvePaymentAccount(userId, dto.paymentAccountId, card.paymentAccountId);

        await this.prisma.account.update({
            where: { id },
            data: {
                name: dto.name?.trim(),
                creditLimit: dto.creditLimit,
                closingDay: dto.closingDay,
                dueDay: dto.dueDay,
                paymentAccountId,
                color: dto.color,
                archived: dto.archived,
            },
        });
        return this.findOne(userId, id);
    }

    async remove(userId: string, id: string) {
        await this.findCard(userId, id);
        const [transactions, recurrences] = await Promise.all([
            this.prisma.transaction.count({
                where: { OR: [{ accountId: id }, { destinationAccountId: id }] },
            }),
            this.prisma.recurrence.count({ where: { accountId: id } }),
        ]);
        if (transactions + recurrences > 0) {
            throw new ConflictException(
                'Este cartão já tem compras ou contas fixas. Arquive em vez de excluir.',
            );
        }
        await this.prisma.account.delete({ where: { id } });
    }

    // ─── Faturas ────────────────────────────────────────────────────────────
    /** Todas as faturas com movimento, mais a atual, em ordem. */
    async findInvoices(userId: string, id: string) {
        const card = await this.findCard(userId, id);
        const movements = (await this.loadMovements(userId, [card])).get(id) ?? [];
        const today = todayDateOnly();
        const months = new Set(movements.map((m) => m.invoiceMonth));
        months.add(invoiceMonthFor(today, cardCycle(card)));

        return [...months]
            .sort()
            .map((month) => this.summary(this.buildInvoice(card, month, movements, today)));
    }

    /** Uma fatura com compras e pagamentos. */
    async findInvoice(userId: string, id: string, month: string) {
        this.assertMonth(month);
        const card = await this.findCard(userId, id);
        const movements = (await this.loadMovements(userId, [card])).get(id) ?? [];
        const invoice = this.buildInvoice(card, month, movements, todayDateOnly());

        return {
            card: { id: card.id, name: card.name, color: card.color },
            ...this.summary(invoice),
            items: invoice.items
                .filter((m) => m.kind !== 'PAYMENT')
                .map((m) => ({
                    id: m.row.id,
                    kind: m.kind,
                    description: m.row.description,
                    amount: m.row.amount.toFixed(2),
                    date: formatDateOnly(m.row.date),
                    category: m.row.category,
                    recurrenceId: m.row.recurrenceId,
                    installment: m.row.installmentGroupId
                        ? {
                            groupId: m.row.installmentGroupId,
                            number: m.row.installmentNumber,
                            total: m.row.installmentTotal,
                        }
                        : null,
                })),
            payments: invoice.items
                .filter((m) => m.kind === 'PAYMENT')
                .map((m) => ({
                    id: m.row.id, // id do lançamento de transferência (para desfazer)
                    amount: m.row.amount.toFixed(2),
                    date: formatDateOnly(m.row.date),
                    account: m.row.account,
                })),
        };
    }

    /** Paga a fatura: transferência da conta para o cartão, marcada com a fatura. */
    async payInvoice(userId: string, id: string, month: string, dto: PayInvoiceDto) {
        this.assertMonth(month);
        const card = await this.findCard(userId, id);
        const movements = (await this.loadMovements(userId, [card])).get(id) ?? [];
        const invoice = this.buildInvoice(card, month, movements, todayDateOnly());

        if (invoice.remaining.lte(EPSILON)) {
            throw new ConflictException('Esta fatura não tem valor a pagar.');
        }
        const amount = dto.amount !== undefined ? new Prisma.Decimal(dto.amount) : invoice.remaining;
        if (amount.gt(invoice.remaining.plus(EPSILON))) {
            throw new BadRequestException(
                `O valor é maior que o restante da fatura (R$ ${invoice.remaining.toFixed(2)}).`,
            );
        }

        const accountId = dto.accountId ?? card.paymentAccountId;
        if (!accountId) {
            throw new BadRequestException('Escolha a conta que vai pagar a fatura.');
        }
        await this.resolvePaymentAccount(userId, accountId);

        const [year, m] = month.split('-');
        await this.prisma.$transaction(async (tx) => {
            // Trava otimista: o restante foi calculado com o cartão lido no início da requisição.
            // Dois pagamentos ao mesmo tempo (envio duplo) não passam ambos pela conferência.
            const locked = await tx.account.updateMany({
                where: { id: card.id, updatedAt: card.updatedAt },
                data: { updatedAt: new Date() },
            });
            if (locked.count === 0) {
                throw new ConflictException(
                    'A fatura mudou enquanto o pagamento era registrado (talvez um envio repetido). Confira o valor e tente de novo.',
                );
            }

            await tx.transaction.create({
                data: {
                    userId,
                    type: TransactionType.TRANSFER,
                    amount,
                    description: `Fatura ${card.name} ${m}/${year}`,
                    date: toDateOnly(dto.date ?? todayDateOnly()),
                    paid: true,
                    accountId,
                    destinationAccountId: card.id,
                    invoiceMonth: month,
                },
            });
        });

        return this.findInvoice(userId, id, month);
    }

    /**
     * Faturas de todos os cartões que ainda têm valor a pagar, inclusive as futuras
     * (parcelas já lançadas). Usado pela Previsão: é quando o dinheiro sai da conta.
     */
    async outstandingInvoices(userId: string) {
        const cards = await this.prisma.account.findMany({
            where: { userId, type: AccountType.CREDIT_CARD },
            include: CARD_INCLUDE,
        });
        const movements = await this.loadMovements(userId, cards);
        const today = todayDateOnly();

        const result: {
            cardId: string;
            cardName: string;
            month: string;
            dueDate: string;
            status: InvoiceStatus;
            remaining: number;
        }[] = [];

        for (const card of cards) {
            const list = movements.get(card.id) ?? [];
            for (const month of new Set(list.map((m) => m.invoiceMonth))) {
                const invoice = this.buildInvoice(card, month, list, today);
                if (invoice.remaining.lte(EPSILON)) continue;
                result.push({
                    cardId: card.id,
                    cardName: card.name,
                    month,
                    dueDate: invoice.dueDate,
                    status: invoice.status,
                    remaining: invoice.remaining.toNumber(),
                });
            }
        }

        return result.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    async findCard(userId: string, id: string): Promise<CardRow> {
        const card = await this.prisma.account.findFirst({
            where: { id, userId, type: AccountType.CREDIT_CARD },
            include: CARD_INCLUDE,
        });
        if (!card) throw new NotFoundException('Cartão não encontrado');
        return card;
    }

    /** Conta que paga a fatura: precisa ser do usuário, não pode ser cartão nem arquivada. */
    private async resolvePaymentAccount(userId: string, accountId?: string | null, previous?: string | null) {
        if (!accountId) return null;
        const account = await this.prisma.account.findFirst({ where: { id: accountId, userId } });
        if (!account) throw new NotFoundException('Conta não encontrada');
        if (account.type === AccountType.CREDIT_CARD) {
            throw new BadRequestException('A fatura precisa ser paga por uma conta, não por outro cartão.');
        }
        if (account.archived && accountId !== previous) {
            throw new BadRequestException(`A conta "${account.name}" está arquivada.`);
        }
        return account.id;
    }

    private assertMonth(month: string) {
        if (!MONTH_REGEX.test(month)) {
            throw new BadRequestException('O mês da fatura deve estar no formato AAAA-MM');
        }
    }

    /**
     * Movimentos de cada cartão já com a fatura a que pertencem.
     * Sem invoiceMonth gravado: compra cai pela data; pagamento, no mês em que foi feito.
     */
    private async loadMovements(userId: string, cards: CardRow[]) {
        const result = new Map<string, Movement[]>();
        if (cards.length === 0) return result;

        const byId = new Map(cards.map((c) => [c.id, c]));
        const ids = [...byId.keys()];
        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                paid: true,
                OR: [
                    { accountId: { in: ids } },
                    { type: TransactionType.TRANSFER, destinationAccountId: { in: ids } },
                ],
            },
            include: MOVEMENT_INCLUDE,
            orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        });

        const push = (cardId: string, movement: Movement) => {
            result.set(cardId, [...(result.get(cardId) ?? []), movement]);
        };

        for (const row of rows) {
            const date = formatDateOnly(row.date);
            const destination = row.destinationAccountId ? byId.get(row.destinationAccountId) : undefined;
            if (row.type === TransactionType.TRANSFER && destination) {
                push(destination.id, {
                    kind: 'PAYMENT',
                    invoiceMonth: row.invoiceMonth ?? date.slice(0, 7),
                    row,
                });
            }
            const origin = byId.get(row.accountId);
            if (origin) {
                push(origin.id, {
                    kind: row.type === TransactionType.INCOME ? 'CREDIT' : 'CHARGE',
                    invoiceMonth: row.invoiceMonth ?? invoiceMonthFor(date, cardCycle(origin)),
                    row,
                });
            }
        }
        return result;
    }

    private buildInvoice(card: CardRow, month: string, movements: Movement[], today: string) {
        const cycle = cardCycle(card);
        const items = movements.filter((m) => m.invoiceMonth === month);

        let charges = ZERO;
        let credits = ZERO;
        let paid = ZERO;
        for (const m of items) {
            if (m.kind === 'CHARGE') charges = charges.plus(m.row.amount);
            else if (m.kind === 'CREDIT') credits = credits.plus(m.row.amount);
            else paid = paid.plus(m.row.amount);
        }

        // Sobra das faturas anteriores (pagamento a mais, estorno) abate esta
        const previousCredit = new Prisma.Decimal(carriedCreditCents(this.netByMonth(movements), month)).dividedBy(100);

        const total = charges.minus(credits);
        const rawRemaining = total.minus(paid).minus(previousCredit);
        const remaining = rawRemaining.lt(0) ? ZERO : rawRemaining;
        const closingDate = closingDateFor(month, cycle);
        const dueDate = dueDateForInvoice(month, cycle);

        let status: InvoiceStatus;
        if (today < closingDate) status = 'OPEN';
        else if (remaining.lte(EPSILON)) status = 'PAID';
        else if (today > dueDate) status = 'OVERDUE';
        else if (paid.gt(0)) status = 'PARTIAL';
        else status = 'CLOSED';

        return { month, closingDate, dueDate, status, total, paid, previousCredit, remaining, items };
    }

    /** Por fatura: compras − estornos − pagamentos, em centavos (positivo = falta pagar). */
    private netByMonth(movements: Movement[]) {
        const net = new Map<string, number>();
        for (const m of movements) {
            const cents = m.row.amount.times(100).toNumber();
            const signed = m.kind === 'CHARGE' ? cents : -cents;
            net.set(m.invoiceMonth, (net.get(m.invoiceMonth) ?? 0) + signed);
        }
        return net;
    }

    private summary(invoice: ReturnType<CardsService['buildInvoice']>) {
        return {
            month: invoice.month,
            closingDate: invoice.closingDate,
            dueDate: invoice.dueDate,
            status: invoice.status,
            total: invoice.total.toFixed(2),
            paid: invoice.paid.toFixed(2),
            /** Crédito que veio das faturas anteriores e abateu esta */
            previousCredit: invoice.previousCredit.toFixed(2),
            remaining: invoice.remaining.toFixed(2),
            itemsCount: invoice.items.filter((m) => m.kind !== 'PAYMENT').length,
        };
    }

    private toResponse(card: CardRow, movements: Movement[], today: string) {
        const cycle = cardCycle(card);

        // Limite usado: tudo que foi comprado (inclusive parcelas futuras) menos o que já foi pago
        let used = ZERO;
        for (const m of movements) {
            used = m.kind === 'CHARGE' ? used.plus(m.row.amount) : used.minus(m.row.amount);
        }
        const limit = card.creditLimit ?? ZERO;
        const current = invoiceMonthFor(today, cycle);

        // Faturas já fechadas que ainda têm valor a pagar
        const pending = [...new Set(movements.map((m) => m.invoiceMonth))]
            .filter((month) => month < current)
            .sort()
            .map((month) => this.buildInvoice(card, month, movements, today))
            .filter((invoice) => invoice.status !== 'PAID')
            .map((invoice) => this.summary(invoice));

        return {
            id: card.id,
            name: card.name,
            color: card.color,
            archived: card.archived,
            creditLimit: limit.toFixed(2),
            closingDay: cycle.closingDay,
            dueDay: cycle.dueDay,
            paymentAccount: card.paymentAccount,
            used: used.toFixed(2),
            available: limit.minus(used).toFixed(2),
            currentInvoice: this.summary(this.buildInvoice(card, current, movements, today)),
            pendingInvoices: pending,
            createdAt: card.createdAt,
        };
    }
}