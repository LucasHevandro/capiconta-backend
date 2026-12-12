import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
    AccountType,
    GoalStatus,
    InvestmentKind,
    InvestmentOperationKind,
    Prisma,
    TransactionType,
} from '../generated/prisma/client';
import { formatDateOnly, toDateOnly, todayDateOnly } from '../common/month';
import { formatMoney } from '../common/money';
import { AccountsService } from '../accounts/accounts.service';
import { computePosition, type PositionOperation } from './position';
import { valueFixedIncome, type FixedIncomeTerms, type IndexSeries } from './fixed-income';
import { EconomicIndexesService } from './economic-indexes.service';
import { MarketQuotesService, quoteKey, quoteSourceOf, type StoredQuote } from './market-quotes.service';
import { POPULAR_COINS } from './market-clients';
import {
    formatQuantity,
    InvestmentRuleError,
    isFixedIncome,
    normalizeTicker,
    operationValues,
    type OperationInput,
} from './investment-rules';
import { CreateInvestmentDto } from './dto/create-investment.dto';
import { UpdateInvestmentDto } from './dto/update-investment.dto';
import { CreateOperationDto } from './dto/create-operation.dto';
import { LookupQueryDto } from './dto/lookup-query.dto';
import { effectivePortfolioClass, storedPortfolioClass } from './portfolio-classes';

const NAME_SELECT = { select: { id: true, name: true } } as const;

/** Posição na resposta (valores em texto, como o resto da API). */
interface PositionResponse {
    quantity: string | null;
    averagePrice: string | null;
    invested: string;
    value: string | null;
    gain: string | null;
    realized: string | null;
}

const INVESTMENT_INCLUDE = {
    goal: NAME_SELECT,
    operations: {
        include: {
            transaction: { select: { account: NAME_SELECT, destinationAccount: NAME_SELECT } },
        },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    },
    incomes: {
        include: { transaction: { select: { account: NAME_SELECT } } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    },
} satisfies Prisma.InvestmentInclude;

type InvestmentWithRelations = Prisma.InvestmentGetPayload<{ include: typeof INVESTMENT_INCLUDE }>;
type Operation = InvestmentWithRelations['operations'][number];

const INVESTMENT_ACCOUNT_NAME = 'Investimentos';

const brDate = (date: string) => date.split('-').reverse().join('/');

function toPositionOperation(op: Pick<Operation, 'kind' | 'date' | 'quantity' | 'price' | 'fees'>): PositionOperation {
    return {
        kind: op.kind,
        date: formatDateOnly(op.date),
        quantity: op.quantity ?? 0,
        price: op.price ?? 0,
        fees: op.fees,
    };
}

const brMoney = (value: number) =>
    value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');

const EMPTY_SERIES: IndexSeries = { cdi: [], ipca: [] };

function fixedIncomeTerms(investment: Pick<InvestmentWithRelations, 'indexer' | 'rate' | 'taxExempt'>): FixedIncomeTerms {
    return {
        indexer: investment.indexer ?? 'PREFIXED',
        rate: investment.rate?.toNumber() ?? 0,
        taxExempt: investment.taxExempt,
    };
}

function fixedIncomeOperations(ops: Pick<Operation, 'kind' | 'date' | 'amount'>[]) {
    return ops.map((o) => ({ kind: o.kind, date: formatDateOnly(o.date), amount: o.amount.toNumber() }));
}

/** Converte regra quebrada em 400 com a mesma mensagem. */
function rule<T>(fn: () => T): T {
    try {
        return fn();
    } catch (error) {
        if (error instanceof InvestmentRuleError) throw new BadRequestException(error.message);
        throw error;
    }
}

@Injectable()
export class InvestmentsService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private indexes: EconomicIndexesService,
        private quotes: MarketQuotesService,
    ) { }

    // ─── Leitura ────────────────────────────────────────────────────────────
    async findAll(userId: string, includeArchived = false) {
        const investments = await this.prisma.investment.findMany({
            where: { userId, ...(includeArchived ? {} : { archived: false }) },
            include: INVESTMENT_INCLUDE,
            orderBy: [{ archived: 'asc' }, { kind: 'asc' }, { name: 'asc' }],
        });
        const [series, quotes] = await Promise.all([this.seriesFor(investments), this.quotesFor(investments)]);
        return investments.map((i) => this.toResponse(i, series, quotes));
    }

    async findOne(userId: string, id: string) {
        const investment = await this.findOwned(userId, id);
        const [series, quotes] = await Promise.all([this.seriesFor([investment]), this.quotesFor([investment])]);
        return this.toResponse(investment, series, quotes, true);
    }

    /**
     * Investimentos ligados a metas, por meta: valor de hoje, o dinheiro aplicado/resgatado
     * por mês (entra no ritmo da meta) e a lista para a tela da meta.
     */
    async goalHoldings(userId: string) {
        const result = new Map<
            string,
            { value: number; flows: { month: string; value: number }[]; items: { id: string; name: string; kind: InvestmentKind; value: string }[] }
        >();
        const investments = await this.prisma.investment.findMany({
            where: { userId, goalId: { not: null }, archived: false },
            include: INVESTMENT_INCLUDE,
            orderBy: { name: 'asc' },
        });
        if (investments.length === 0) return result;

        const [series, quotes] = await Promise.all([this.seriesFor(investments), this.quotesFor(investments)]);
        for (const investment of investments) {
            const { position } = this.toResponse(investment, series, quotes);
            // Sem cotação ainda: conta pelo custo
            const value = Number(position.value ?? position.invested);
            const entry = result.get(investment.goalId!) ?? { value: 0, flows: [], items: [] };
            entry.value += value;
            for (const op of investment.operations) {
                const amount = op.amount.toNumber();
                entry.flows.push({
                    month: formatDateOnly(op.date).slice(0, 7),
                    value: op.kind === InvestmentOperationKind.BUY ? amount : -amount,
                });
            }
            entry.items.push({
                id: investment.id,
                name: investment.ticker && !isFixedIncome(investment.kind) ? investment.ticker.toUpperCase() : investment.name,
                kind: investment.kind,
                value: formatMoney(value),
            });
            result.set(investment.goalId!, entry);
        }
        return result;
    }

    /** Busca o código antes de cadastrar: nome e cotação para a tela mostrar. */
    async lookup(query: LookupQueryDto) {
        const ticker = rule(() => normalizeTicker(query.kind, query.code))!;
        const result = await this.quotes.lookup(query.kind, ticker);
        if (result.status === 'not_found') throw new NotFoundException(this.notFoundMessage(query.kind, ticker));
        if (result.status === 'unavailable') {
            throw new ServiceUnavailableException('Não foi possível buscar a cotação agora. Tente de novo em instantes.');
        }
        return { symbol: result.symbol, name: result.name, price: String(result.price), quotedAt: result.quotedAt };
    }

    /** Moedas sugeridas na tela "Novo investimento". */
    coins() {
        return POPULAR_COINS;
    }

    // ─── Cadastro ───────────────────────────────────────────────────────────
    async create(userId: string, dto: CreateInvestmentDto) {
        const name = dto.name?.trim();
        if (!name) throw new BadRequestException('Informe o nome do investimento.');

        const fixed = isFixedIncome(dto.kind);
        const ticker = rule(() => normalizeTicker(dto.kind, dto.ticker));
        if (fixed && (dto.indexer === undefined || dto.rate === undefined)) {
            throw new BadRequestException('Informe a rentabilidade: indexador e taxa.');
        }
        if (ticker) {
            const existing = await this.prisma.investment.findFirst({
                where: { userId, kind: dto.kind, ticker, archived: false },
                select: { id: true },
            });
            if (existing) {
                throw new ConflictException(`Você já tem ${ticker.toUpperCase()} na carteira. Registre a compra nele.`);
            }
        }

        const values = rule(() => operationValues(dto.kind, InvestmentOperationKind.BUY, dto));
        if (ticker) {
            // Confere se o código existe; com a fonte fora do ar, cadastra assim mesmo (cotação vem depois)
            const lookup = await this.quotes.lookup(dto.kind, ticker);
            if (lookup.status === 'not_found') throw new BadRequestException(this.notFoundMessage(dto.kind, ticker));
        }
        const goalId = await this.resolveGoal(userId, dto.goalId);
        const origin = await this.resolveCashAccount(userId, dto.accountId);
        const date = toDateOnly(dto.date ?? todayDateOnly());

        const id = await this.prisma.$transaction(async (tx) => {
            const investmentAccountId = await this.investmentAccountId(tx, userId);
            const investment = await tx.investment.create({
                data: {
                    userId,
                    kind: dto.kind,
                    name,
                    ticker,
                    issuer: fixed ? dto.issuer?.trim() || null : null,
                    indexer: fixed ? dto.indexer : null,
                    rate: fixed ? dto.rate : null,
                    maturityDate: fixed && dto.maturityDate ? toDateOnly(dto.maturityDate) : null,
                    taxExempt: fixed ? (dto.taxExempt ?? false) : false,
                    portfolioClass: storedPortfolioClass(dto.kind, ticker, dto.portfolioClass ?? null),
                    goalId,
                    notes: dto.notes?.trim() || null,
                },
            });
            await this.createOperation(tx, {
                userId,
                investmentId: investment.id,
                label: name,
                kind: InvestmentOperationKind.BUY,
                fixed,
                date,
                values,
                cashAccountId: origin,
                investmentAccountId,
            });
            return investment.id;
        });

        if (fixed) await this.indexes.ensureFrom(formatDateOnly(date));
        return this.findOne(userId, id);
    }

    async update(userId: string, id: string, dto: UpdateInvestmentDto) {
        const investment = await this.findOwned(userId, id);
        const fixed = isFixedIncome(investment.kind);
        const touchesFixedFields = [dto.issuer, dto.indexer, dto.rate, dto.maturityDate, dto.taxExempt].some(
            (v) => v !== undefined,
        );
        if (!fixed && touchesFixedFields) {
            throw new BadRequestException('Emissor, indexador, taxa e vencimento são só da renda fixa.');
        }
        if (dto.name !== undefined && !dto.name.trim()) {
            throw new BadRequestException('Informe o nome do investimento.');
        }

        const goalId =
            dto.goalId === undefined ? undefined : await this.resolveGoal(userId, dto.goalId, investment.goalId);

        await this.prisma.investment.update({
            where: { id },
            data: {
                name: dto.name?.trim(),
                issuer: dto.issuer === undefined ? undefined : dto.issuer?.trim() || null,
                indexer: dto.indexer,
                rate: dto.rate,
                maturityDate:
                    dto.maturityDate === undefined ? undefined : dto.maturityDate ? toDateOnly(dto.maturityDate) : null,
                taxExempt: dto.taxExempt,
                portfolioClass:
                    dto.portfolioClass === undefined
                        ? undefined
                        : storedPortfolioClass(investment.kind, investment.ticker, dto.portfolioClass),
                goalId,
                notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
                archived: dto.archived,
            },
        });
        return this.findOne(userId, id);
    }

    /** Exclui o ativo e desfaz as transferências das operações (o dinheiro volta para as contas). */
    async remove(userId: string, id: string) {
        const investment = await this.findOwned(userId, id);
        const transactionIds = [...investment.operations, ...investment.incomes].flatMap((o) =>
            o.transactionId ? [o.transactionId] : [],
        );

        await this.prisma.$transaction([
            this.prisma.transaction.deleteMany({ where: { id: { in: transactionIds }, userId } }),
            this.prisma.investment.delete({ where: { id } }),
        ]);
    }

    // ─── Operações ──────────────────────────────────────────────────────────
    async addOperation(userId: string, id: string, dto: CreateOperationDto) {
        const investment = await this.findOwned(userId, id);
        if (investment.archived) {
            throw new BadRequestException('Reative o investimento para registrar operações.');
        }

        const fixed = isFixedIncome(investment.kind);
        const values = rule(() => operationValues(investment.kind, dto.kind, dto as OperationInput));
        const dateText = dto.date ?? todayDateOnly();

        if (!fixed && dto.kind === InvestmentOperationKind.SELL) {
            const current = investment.operations.map(toPositionOperation);
            const { oversoldAt } = computePosition([
                ...current,
                { kind: 'SELL', date: dateText, quantity: values.quantity!, price: values.price!, fees: values.fees },
            ]);
            if (oversoldAt === dateText) {
                const held = computePosition(current.filter((op) => op.date <= dateText)).quantity;
                throw new BadRequestException(
                    `Em ${brDate(dateText)} você tinha ${formatQuantity(held).replace('.', ',')} ${this.unit(investment.kind)}.`,
                );
            }
            if (oversoldAt) {
                throw new BadRequestException(
                    `Com esta venda, a venda de ${brDate(oversoldAt)} ficaria maior que a quantidade que você tinha.`,
                );
            }
        }

        if (fixed) {
            const first = investment.operations[0] ? formatDateOnly(investment.operations[0].date) : dateText;
            await this.indexes.ensureFrom(first < dateText ? first : dateText);
        }
        if (fixed && dto.kind === InvestmentOperationKind.SELL) {
            const terms = fixedIncomeTerms(investment);
            const series = await this.seriesFor([investment], dateText);
            const current = fixedIncomeOperations(investment.operations);
            const { oversoldAt } = valueFixedIncome(
                [...current, { kind: 'SELL', date: dateText, amount: values.amount }],
                terms,
                series,
                dateText,
            );
            if (oversoldAt === dateText) {
                const available = valueFixedIncome(current.filter((o) => o.date <= dateText), terms, series, dateText).net;
                throw new BadRequestException(
                    `Em ${brDate(dateText)} o disponível para resgate era cerca de ${brMoney(available)} (líquido de impostos).`,
                );
            }
            if (oversoldAt) {
                throw new BadRequestException(
                    `Com este resgate, o resgate de ${brDate(oversoldAt)} ficaria maior que o disponível.`,
                );
            }
        }

        const cashAccountId = await this.resolveCashAccount(userId, dto.accountId);
        await this.prisma.$transaction(async (tx) => {
            await this.createOperation(tx, {
                userId,
                investmentId: id,
                label: investment.ticker ? investment.ticker.toUpperCase() : investment.name,
                kind: dto.kind,
                fixed,
                date: toDateOnly(dateText),
                values,
                cashAccountId,
                investmentAccountId: await this.investmentAccountId(tx, userId),
            });
        });

        return this.findOne(userId, id);
    }

    /** Desfaz uma operação (apaga a transferência junto). */
    async removeOperation(userId: string, investmentId: string, operationId: string) {
        const investment = await this.findOwned(userId, investmentId);
        const operation = investment.operations.find((o) => o.id === operationId);
        if (!operation) throw new NotFoundException('Operação não encontrada');

        if (operation.kind === InvestmentOperationKind.BUY) {
            const rest = investment.operations.filter((o) => o.id !== operationId);
            const fixed = isFixedIncome(investment.kind);
            const { oversoldAt } = fixed
                ? valueFixedIncome(
                    fixedIncomeOperations(rest),
                    fixedIncomeTerms(investment),
                    await this.seriesFor([investment]),
                    todayDateOnly(),
                )
                : computePosition(rest.map(toPositionOperation));
            if (oversoldAt) {
                throw new ConflictException(
                    fixed
                        ? `Sem esta aplicação, o resgate de ${brDate(oversoldAt)} ficaria maior que o disponível. Desfaça o resgate primeiro.`
                        : `Sem esta compra, a venda de ${brDate(oversoldAt)} ficaria maior que a quantidade. Desfaça a venda primeiro.`,
                );
            }
        }

        if (operation.transactionId) {
            // Cascade apaga a operação junto
            await this.prisma.transaction.delete({ where: { id: operation.transactionId } });
        } else {
            await this.prisma.investmentOperation.delete({ where: { id: operationId } });
        }
        return this.findOne(userId, investmentId);
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    private async findOwned(userId: string, id: string) {
        const investment = await this.prisma.investment.findFirst({
            where: { id, userId },
            include: INVESTMENT_INCLUDE,
        });
        if (!investment) throw new NotFoundException('Investimento não encontrado');
        return investment;
    }

    private async createOperation(
        tx: Prisma.TransactionClient,
        input: {
            userId: string;
            investmentId: string;
            label: string;
            kind: InvestmentOperationKind;
            fixed: boolean;
            date: Date;
            values: ReturnType<typeof operationValues>;
            cashAccountId: string;
            investmentAccountId: string;
        },
    ) {
        const buy = input.kind === InvestmentOperationKind.BUY;
        const verb = input.fixed ? (buy ? 'Aplicação' : 'Resgate') : buy ? 'Compra' : 'Venda';
        const transaction = await tx.transaction.create({
            data: {
                userId: input.userId,
                type: TransactionType.TRANSFER,
                amount: input.values.amount,
                description: `${verb}: ${input.label}`,
                date: input.date,
                paid: true,
                accountId: buy ? input.cashAccountId : input.investmentAccountId,
                destinationAccountId: buy ? input.investmentAccountId : input.cashAccountId,
            },
        });
        await tx.investmentOperation.create({
            data: {
                investmentId: input.investmentId,
                kind: input.kind,
                date: input.date,
                quantity: input.values.quantity,
                price: input.values.price,
                fees: input.values.fees,
                amount: input.values.amount,
                transactionId: transaction.id,
            },
        });
    }

    /** Conta "Investimentos" do usuário: criada no primeiro uso, reativada se estava arquivada. */
    private async investmentAccountId(tx: Prisma.TransactionClient, userId: string) {
        const existing = await tx.account.findFirst({
            where: { userId, type: AccountType.INVESTMENT },
            orderBy: { createdAt: 'asc' },
        });
        if (existing) {
            if (existing.archived) {
                await tx.account.update({ where: { id: existing.id }, data: { archived: false } });
            }
            return existing.id;
        }
        const created = await tx.account.create({
            data: { userId, name: INVESTMENT_ACCOUNT_NAME, type: AccountType.INVESTMENT },
        });
        return created.id;
    }

    /** Conta de dinheiro de onde sai ou para onde volta: nem cartão, nem a própria conta de investimentos. */
    private async resolveCashAccount(userId: string, accountId: string) {
        const account = await this.accounts.findUsable(userId, accountId, {
            cardMessage: 'Use uma conta, não um cartão.',
        });
        if (account.type === AccountType.INVESTMENT) {
            throw new BadRequestException('Escolha a conta de onde sai ou para onde volta o dinheiro.');
        }
        return account.id;
    }

    /** Meta do usuário; arquivada só se já estava ligada. */
    private async resolveGoal(userId: string, goalId?: string | null, previous?: string | null) {
        if (!goalId) return null;
        const goal = await this.prisma.goal.findFirst({ where: { id: goalId, userId } });
        if (!goal) throw new NotFoundException('Meta não encontrada');
        if (goal.status === GoalStatus.ARCHIVED && goal.id !== previous) {
            throw new BadRequestException(`A meta "${goal.name}" está arquivada.`);
        }
        return goal.id;
    }

    /** CDI/IPCA desde a operação mais antiga de renda fixa da lista (nada se não houver renda fixa). */
    private async seriesFor(investments: InvestmentWithRelations[], extraDate?: string): Promise<IndexSeries> {
        const dates = investments
            .filter((i) => isFixedIncome(i.kind) && i.operations.length > 0)
            .map((i) => formatDateOnly(i.operations[0].date));
        if (extraDate && dates.length) dates.push(extraDate);
        if (dates.length === 0) return EMPTY_SERIES;
        return this.indexes.load(dates.sort()[0]);
    }

    private quotesFor(investments: InvestmentWithRelations[]) {
        return this.quotes.load(
            investments
                .filter((i) => i.ticker && !isFixedIncome(i.kind))
                .map((i) => ({ source: quoteSourceOf(i.kind), symbol: i.ticker! })),
        );
    }

    private notFoundMessage(kind: InvestmentKind, ticker: string) {
        return kind === InvestmentKind.CRYPTO
            ? `Não encontramos a moeda "${ticker}" na CoinGecko.`
            : `Não encontramos ${ticker} na B3. Confira o código.`;
    }

    private unit(kind: InvestmentKind) {
        if (kind === InvestmentKind.STOCK) return 'ações';
        if (kind === InvestmentKind.CRYPTO) return 'unidades';
        return 'cotas';
    }

    private toResponse(
        investment: InvestmentWithRelations,
        series: IndexSeries,
        quotes: Map<string, StoredQuote>,
        detail = false,
    ) {
        const fixed = isFixedIncome(investment.kind);
        const ops = investment.operations;

        let position: PositionResponse;
        let fixedIncome: Record<string, unknown> | null = null;
        let quote: { price: string; quotedAt: Date; name: string | null } | null = null;
        if (fixed) {
            const v = valueFixedIncome(fixedIncomeOperations(ops), fixedIncomeTerms(investment), series, todayDateOnly());
            position = {
                quantity: null,
                averagePrice: null,
                invested: formatMoney(v.invested),
                value: formatMoney(v.gross),
                gain: formatMoney(v.gain),
                realized: null,
            };
            fixedIncome = {
                gross: formatMoney(v.gross),
                gain: formatMoney(v.gain),
                iof: formatMoney(v.iof),
                ir: formatMoney(v.ir),
                net: formatMoney(v.net),
                irRate: v.irRate,
                nextIrDrop: v.nextIrDrop,
                ratesUntil: v.ratesUntil,
            };
        } else {
            const p = computePosition(ops.map(toPositionOperation));
            const stored = investment.ticker ? quotes.get(quoteKey(quoteSourceOf(investment.kind), investment.ticker)) : undefined;
            const value = stored ? stored.price.times(p.quantity) : null;
            if (stored) quote = { price: stored.price.toString(), quotedAt: stored.quotedAt, name: stored.name };
            position = {
                quantity: formatQuantity(p.quantity),
                averagePrice: p.quantity ? new Prisma.Decimal(p.averagePrice).toFixed(6) : null,
                invested: formatMoney(p.cost),
                value: value ? formatMoney(value) : null,
                gain: value ? formatMoney(value.minus(p.cost)) : null,
                realized: formatMoney(p.realized),
            };
        }

        return {
            id: investment.id,
            kind: investment.kind,
            name: investment.name,
            ticker: investment.ticker,
            issuer: investment.issuer,
            indexer: investment.indexer,
            rate: investment.rate?.toString() ?? null,
            maturityDate: investment.maturityDate ? formatDateOnly(investment.maturityDate) : null,
            taxExempt: investment.taxExempt,
            portfolioClass: effectivePortfolioClass(investment),
            goal: investment.goal,
            archived: investment.archived,
            notes: investment.notes,
            position: {
                ...position,
                incomes: formatMoney(investment.incomes.reduce((sum, i) => sum.plus(i.amount), new Prisma.Decimal(0))),
            },
            quote,
            fixedIncome,
            firstDate: ops.length ? formatDateOnly(ops[0].date) : null,
            createdAt: investment.createdAt,
            ...(detail && {
                operations: [...ops].reverse().map((o) => ({
                    id: o.id,
                    kind: o.kind,
                    date: formatDateOnly(o.date),
                    quantity: o.quantity ? formatQuantity(o.quantity) : null,
                    price: o.price?.toString() ?? null,
                    fees: o.fees.toFixed(2),
                    amount: o.amount.toFixed(2),
                    // A outra ponta da transferência: de onde saiu (compra) ou para onde voltou (venda)
                    account:
                        (o.kind === InvestmentOperationKind.BUY
                            ? o.transaction?.account
                            : o.transaction?.destinationAccount) ?? null,
                })),
                incomes: investment.incomes.map((i) => ({
                    id: i.id,
                    kind: i.kind,
                    date: formatDateOnly(i.date),
                    amount: i.amount.toFixed(2),
                    account: i.transaction?.account ?? null,
                })),
            }),
        };
    }
}