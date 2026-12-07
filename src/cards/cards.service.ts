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
type MovementKind = 'CHARGE' | 'CREDIT' | 'PAYMENT';

interface Movement {
    kind: MovementKind;
    invoiceMonth: string;
    row: MovementRow;
}

/** Totais de uma fatura. itemsCount = compras + estornos (pagamentos não contam). */
interface InvoiceTotals {
    charges: Prisma.Decimal;
    credits: Prisma.Decimal;
    paid: Prisma.Decimal;
    itemsCount: number;
}

/**
 * Totais de cada fatura do cartão, somados no banco. As telas de cartões e a previsão
 * só precisam dos totais; as compras uma a uma são buscadas só na fatura aberta na tela.
 */
interface CardLedger {
    byMonth: Map<string, InvoiceTotals>;
    /** Por fatura: compras − estornos − pagamentos, em centavos (positivo = falta pagar) */
    net: Map<string, number>;
}

const emptyTotals = (): InvoiceTotals => ({ charges: ZERO, credits: ZERO, paid: ZERO, itemsCount: 0 });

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
        const ledgers = await this.loadLedgers(userId, cards);
        const today = todayDateOnly();
        return cards.map((c) => this.toResponse(c, ledgers.get(c.id)!, today));
    }

    async findOne(userId: string, id: string) {
        const card = await this.findCard(userId, id);
        const ledgers = await this.loadLedgers(userId, [card]);
        return this.toResponse(card, ledgers.get(id)!, todayDateOnly());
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
        return this.toResponse(card, { byMonth: new Map(), net: new Map() }, todayDateOnly());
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
        const ledger = (await this.loadLedgers(userId, [card])).get(id)!;
        const today = todayDateOnly();
        const months = new Set(ledger.byMonth.keys());
        months.add(invoiceMonthFor(today, cardCycle(card)));

        return [...months]
            .sort()
            .map((month) => this.summary(this.buildInvoice(card, month, ledger, today)));
    }

    /** Uma fatura com compras e pagamentos. */
    async findInvoice(userId: string, id: string, month: string) {
        this.assertMonth(month);
        const card = await this.findCard(userId, id);
        const [ledgers, items] = await Promise.all([
            this.loadLedgers(userId, [card]),
            this.loadInvoiceItems(userId, card, month),
        ]);
        const invoice = { ...this.buildInvoice(card, month, ledgers.get(id)!, todayDateOnly()), items };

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
        const ledger = (await this.loadLedgers(userId, [card])).get(id)!;
        const invoice = this.buildInvoice(card, month, ledger, todayDateOnly());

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
        const ledgers = await this.loadLedgers(userId, cards);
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
            const ledger = ledgers.get(card.id)!;
            for (const month of ledger.byMonth.keys()) {
                const invoice = this.buildInvoice(card, month, ledger, today);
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
     * Totais por fatura de cada cartão, somados no banco (duas consultas agrupadas),
     * em vez de carregar o histórico inteiro de lançamentos a cada tela.
     */
    private async loadLedgers(userId: string, cards: CardRow[]) {
        const result = new Map<string, CardLedger>(
            cards.map((c) => [c.id, { byMonth: new Map(), net: new Map() }]),
        );
        if (cards.length === 0) return result;

        const byId = new Map(cards.map((c) => [c.id, c]));
        const ids = [...byId.keys()];

        const [purchases, payments, legacy] = await Promise.all([
            // Compras e estornos lançados no cartão
            this.prisma.transaction.groupBy({
                by: ['accountId', 'invoiceMonth', 'type'],
                where: { userId, paid: true, accountId: { in: ids }, invoiceMonth: { not: null } },
                _sum: { amount: true },
                _count: { _all: true },
            }),
            // Pagamentos de fatura: transferências para o cartão
            this.prisma.transaction.groupBy({
                by: ['destinationAccountId', 'invoiceMonth'],
                where: {
                    userId,
                    paid: true,
                    type: TransactionType.TRANSFER,
                    destinationAccountId: { in: ids },
                    invoiceMonth: { not: null },
                },
                _sum: { amount: true },
            }),
            // Sem fatura gravada (não deveria haver depois do R5): calcula como antes
            this.prisma.transaction.findMany({
                where: {
                    userId,
                    paid: true,
                    invoiceMonth: null,
                    OR: [
                        { accountId: { in: ids } },
                        { type: TransactionType.TRANSFER, destinationAccountId: { in: ids } },
                    ],
                },
                select: { type: true, amount: true, date: true, accountId: true, destinationAccountId: true },
            }),
        ]);

        const add = (cardId: string, month: string, kind: MovementKind, amount: Prisma.Decimal, count: number) => {
            const ledger = result.get(cardId)!;
            const totals = ledger.byMonth.get(month) ?? emptyTotals();
            if (kind === 'CHARGE') totals.charges = totals.charges.plus(amount);
            else if (kind === 'CREDIT') totals.credits = totals.credits.plus(amount);
            else totals.paid = totals.paid.plus(amount);
            if (kind !== 'PAYMENT') totals.itemsCount += count;
            ledger.byMonth.set(month, totals);
        };

        for (const row of purchases) {
            add(row.accountId, row.invoiceMonth!, this.purchaseKind(row.type), row._sum.amount ?? ZERO, row._count._all);
        }
        for (const row of payments) {
            add(row.destinationAccountId!, row.invoiceMonth!, 'PAYMENT', row._sum.amount ?? ZERO, 1);
        }
        for (const row of legacy) {
            for (const movement of this.classify(row, byId)) {
                add(movement.cardId, movement.invoiceMonth, movement.kind, row.amount, 1);
            }
        }

        for (const ledger of result.values()) {
            for (const [month, totals] of ledger.byMonth) {
                const cents = totals.charges.minus(totals.credits).minus(totals.paid).times(100).toNumber();
                ledger.net.set(month, cents);
            }
        }
        return result;
    }

    /** Compras, estornos e pagamentos de uma fatura, para a tela da fatura. */
    private async loadInvoiceItems(userId: string, card: CardRow, month: string): Promise<Movement[]> {
        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                paid: true,
                OR: [
                    { accountId: card.id, invoiceMonth: month },
                    { type: TransactionType.TRANSFER, destinationAccountId: card.id, invoiceMonth: month },
                    // sem fatura gravada: filtrado abaixo pela fatura calculada
                    { accountId: card.id, invoiceMonth: null },
                    { type: TransactionType.TRANSFER, destinationAccountId: card.id, invoiceMonth: null },
                ],
            },
            include: MOVEMENT_INCLUDE,
            orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        });

        const byId = new Map([[card.id, card]]);
        const items: Movement[] = [];
        for (const row of rows) {
            for (const movement of this.classify(row, byId)) {
                if (movement.cardId === card.id && movement.invoiceMonth === month) {
                    items.push({ kind: movement.kind, invoiceMonth: month, row });
                }
            }
        }
        return items;
    }

    /**
     * Em que cartão e fatura um lançamento entra. Transferência para o cartão é pagamento;
     * o que sai do cartão é compra (ou estorno, se for entrada).
     * Sem invoiceMonth gravado: compra cai pela data; pagamento, no mês em que foi feito.
     */
    private classify(
        row: {
            type: TransactionType;
            date: Date;
            accountId: string;
            destinationAccountId: string | null;
            invoiceMonth?: string | null;
        },
        cards: Map<string, CardRow>,
    ) {
        const date = formatDateOnly(row.date);
        const result: { cardId: string; kind: MovementKind; invoiceMonth: string }[] = [];

        const destination = row.destinationAccountId ? cards.get(row.destinationAccountId) : undefined;
        if (row.type === TransactionType.TRANSFER && destination) {
            result.push({ cardId: destination.id, kind: 'PAYMENT', invoiceMonth: row.invoiceMonth ?? date.slice(0, 7) });
        }
        const origin = cards.get(row.accountId);
        if (origin) {
            result.push({
                cardId: origin.id,
                kind: this.purchaseKind(row.type),
                invoiceMonth: row.invoiceMonth ?? invoiceMonthFor(date, cardCycle(origin)),
            });
        }
        return result;
    }

    private purchaseKind(type: TransactionType): MovementKind {
        return type === TransactionType.INCOME ? 'CREDIT' : 'CHARGE';
    }

    private buildInvoice(card: CardRow, month: string, ledger: CardLedger, today: string) {
        const cycle = cardCycle(card);
        const { charges, credits, paid, itemsCount } = ledger.byMonth.get(month) ?? emptyTotals();

        // Sobra das faturas anteriores (pagamento a mais, estorno) abate esta
        const previousCredit = new Prisma.Decimal(carriedCreditCents(ledger.net, month)).dividedBy(100);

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

        return { month, closingDate, dueDate, status, total, paid, previousCredit, remaining, itemsCount };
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
            itemsCount: invoice.itemsCount,
        };
    }

    private toResponse(card: CardRow, ledger: CardLedger, today: string) {
        const cycle = cardCycle(card);

        // Limite usado: tudo que foi comprado (inclusive parcelas futuras) menos o que já foi pago
        let used = ZERO;
        for (const totals of ledger.byMonth.values()) {
            used = used.plus(totals.charges).minus(totals.credits).minus(totals.paid);
        }
        const limit = card.creditLimit ?? ZERO;
        const current = invoiceMonthFor(today, cycle);

        // Faturas já fechadas que ainda têm valor a pagar
        const pending = [...ledger.byMonth.keys()]
            .filter((month) => month < current)
            .sort()
            .map((month) => this.buildInvoice(card, month, ledger, today))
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
            currentInvoice: this.summary(this.buildInvoice(card, current, ledger, today)),
            pendingInvoices: pending,
            createdAt: card.createdAt,
        };
    }
}