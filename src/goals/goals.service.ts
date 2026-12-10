import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
    GoalContributionKind,
    GoalStatus,
    Prisma,
    TransactionType,
} from '../generated/prisma/client';
import {
    currentMonth,
    formatDateOnly,
    monthRange,
    shiftMonth,
    toDateOnly,
    todayDateOnly,
} from '../common/month';
import { formatMoney } from '../common/money';
import { goalProgress } from './goal-progress';
import { CreateGoalDto } from './dto/create-goal.dto';
import { UpdateGoalDto } from './dto/update-goal.dto';
import { ContributeDto } from './dto/contribute.dto';
import { AccountsService } from '../accounts/accounts.service';
import { InvestmentsService } from '../investments/investments.service';

type GoalHoldings = Awaited<ReturnType<InvestmentsService['goalHoldings']>>;
type GoalHolding = GoalHoldings extends Map<string, infer H> ? H : never;


const EPSILON = 0.005;

const GOAL_INCLUDE = {
    account: { select: { id: true, name: true } },
    contributions: {
        include: {
            transaction: {
                select: {
                    amount: true,
                    account: { select: { id: true, name: true } },
                    destinationAccount: { select: { id: true, name: true } },
                },
            },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    },
} satisfies Prisma.GoalInclude;

type GoalWithRelations = Prisma.GoalGetPayload<{ include: typeof GOAL_INCLUDE }>;
type Contribution = GoalWithRelations['contributions'][number];



/** Valor do aporte: com transferência ligada, vale o valor dela (pode ter sido editada em Lançamentos). */
function signedValue(c: Contribution) {
    const value = (c.transaction?.amount ?? c.amount).toNumber();
    return c.kind === GoalContributionKind.DEPOSIT ? value : -value;
}

@Injectable()
export class GoalsService {
    constructor(
        private prisma: PrismaService,
        private accounts: AccountsService,
        private investments: InvestmentsService,
    ) { }

    // ─── Leitura ────────────────────────────────────────────────────────────
    async findAll(userId: string, includeArchived = false) {
        const goals = await this.prisma.goal.findMany({
            where: { userId, ...(includeArchived ? {} : { status: { not: GoalStatus.ARCHIVED } }) },
            include: GOAL_INCLUDE,
            orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
        });
        const holdings = await this.investments.goalHoldings(userId);
        return goals.map((g) => this.toResponse(g, holdings.get(g.id)));
    }

    async findOne(userId: string, id: string) {
        const [goal, holdings] = await Promise.all([this.findOwned(userId, id), this.investments.goalHoldings(userId)]);
        return this.toResponse(goal, holdings.get(id), true);
    }

    /** Reserva de emergência: 6 meses dos gastos médios (últimos 3 meses completos). */
    async emergencySuggestion(userId: string) {
        const month = currentMonth();
        const rows = await this.prisma.transaction.findMany({
            where: {
                userId,
                type: TransactionType.EXPENSE,
                paid: true,
                date: { gte: monthRange(shiftMonth(month, -3)).start, lt: monthRange(month).start },
            },
            select: { amount: true, date: true },
        });

        const byMonth = new Map<string, number>();
        for (const row of rows) {
            const m = formatDateOnly(row.date).slice(0, 7);
            byMonth.set(m, (byMonth.get(m) ?? 0) + row.amount.toNumber());
        }
        const basisMonths = byMonth.size;
        const monthlyAverage = basisMonths ? [...byMonth.values()].reduce((s, v) => s + v, 0) / basisMonths : 0;

        return {
            basisMonths,
            monthlyAverage: formatMoney(monthlyAverage),
            months: 6,
            suggested: formatMoney(monthlyAverage * 6),
        };
    }

    // ─── CRUD ───────────────────────────────────────────────────────────────
    async create(userId: string, dto: CreateGoalDto) {
        const accountId = await this.resolveAccount(userId, dto.accountId);
        const goal = await this.prisma.goal.create({
            data: {
                userId,
                name: dto.name.trim(),
                targetAmount: dto.targetAmount,
                targetDate: dto.targetDate ? toDateOnly(dto.targetDate) : null,
                color: dto.color ?? null,
                notes: dto.notes?.trim() || null,
                accountId,
            },
            include: GOAL_INCLUDE,
        });
        return this.toResponse(goal, undefined, true);
    }

    async update(userId: string, id: string, dto: UpdateGoalDto) {
        const goal = await this.findOwned(userId, id);
        const accountId =
            dto.accountId === undefined
                ? undefined
                : await this.resolveAccount(userId, dto.accountId, goal.accountId);

        await this.prisma.goal.update({
            where: { id },
            data: {
                name: dto.name?.trim(),
                targetAmount: dto.targetAmount,
                targetDate:
                    dto.targetDate === undefined ? undefined : dto.targetDate ? toDateOnly(dto.targetDate) : null,
                color: dto.color,
                notes: dto.notes === undefined ? undefined : dto.notes?.trim() || null,
                accountId,
                status: dto.status,
                ...(dto.status === GoalStatus.COMPLETED && goal.status !== GoalStatus.COMPLETED && {
                    completedAt: new Date(),
                }),
                ...(dto.status === GoalStatus.ACTIVE && { completedAt: null }),
            },
        });
        return this.findOne(userId, id);
    }

    async remove(userId: string, id: string) {
        const goal = await this.findOwned(userId, id);
        if (goal.contributions.some((c) => c.transactionId)) {
            throw new ConflictException(
                'Esta meta tem aportes que mexeram nas contas. Arquive a meta, ou desfaça os aportes antes de excluir.',
            );
        }
        await this.prisma.goal.delete({ where: { id } });
    }

    // ─── Guardar / retirar ──────────────────────────────────────────────────
    async contribute(userId: string, id: string, dto: ContributeDto) {
        const goal = await this.findOwned(userId, id);
        if (goal.status !== GoalStatus.ACTIVE) {
            throw new BadRequestException('Reabra a meta para guardar ou retirar dinheiro.');
        }

        const isDeposit = dto.kind === GoalContributionKind.DEPOSIT;
        if (!isDeposit) {
            const saved = goal.contributions.reduce((s, c) => s + signedValue(c), 0);
            if (dto.amount > saved + EPSILON) {
                throw new BadRequestException(`Você tem R$ ${formatMoney(saved).replace('.', ',')} guardado nesta meta.`);
            }
        }

        const date = toDateOnly(dto.date ?? todayDateOnly());
        const note = dto.note?.trim() || null;

        if (!goal.accountId) {
            await this.prisma.goalContribution.create({
                data: { goalId: id, kind: dto.kind, amount: dto.amount, date, note },
            });
            return this.findOne(userId, id);
        }

        // Meta com conta: vira transferência entre a conta escolhida e a conta da meta
        if (!dto.accountId) {
            throw new BadRequestException(
                isDeposit ? 'Escolha de qual conta sai o dinheiro.' : 'Escolha para qual conta o dinheiro volta.',
            );
        }
        if (dto.accountId === goal.accountId) {
            throw new BadRequestException('Escolha uma conta diferente da conta da meta.');
        }
        const other = await this.resolveAccount(userId, dto.accountId);

        await this.prisma.$transaction(async (tx) => {
            const transaction = await tx.transaction.create({
                data: {
                    userId,
                    type: TransactionType.TRANSFER,
                    amount: dto.amount,
                    description: isDeposit ? `Meta: ${goal.name}` : `Retirada da meta: ${goal.name}`,
                    date,
                    paid: true,
                    notes: note,
                    accountId: isDeposit ? other! : goal.accountId!,
                    destinationAccountId: isDeposit ? goal.accountId! : other!,
                },
            });
            await tx.goalContribution.create({
                data: { goalId: id, kind: dto.kind, amount: dto.amount, date, note, transactionId: transaction.id },
            });
        });

        return this.findOne(userId, id);
    }

    /** Desfaz um aporte/retirada (apaga a transferência junto, se houver). */
    async removeContribution(userId: string, goalId: string, contributionId: string) {
        const goal = await this.findOwned(userId, goalId);
        const contribution = goal.contributions.find((c) => c.id === contributionId);
        if (!contribution) throw new NotFoundException('Aporte não encontrado');

        if (contribution.transactionId) {
            // Cascade apaga o aporte junto
            await this.prisma.transaction.delete({ where: { id: contribution.transactionId } });
        } else {
            await this.prisma.goalContribution.delete({ where: { id: contributionId } });
        }
        return this.findOne(userId, goalId);
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    private async findOwned(userId: string, id: string) {
        const goal = await this.prisma.goal.findFirst({ where: { id, userId }, include: GOAL_INCLUDE });
        if (!goal) throw new NotFoundException('Meta não encontrada');
        return goal;
    }

    /** Conta de dinheiro do usuário (não cartão); arquivada só se já estava na meta. */
    private async resolveAccount(userId: string, accountId?: string | null, previous?: string | null) {
        if (!accountId) return null;
        const account = await this.accounts.findUsable(userId, accountId, {
            previous,
            cardMessage: 'Use uma conta, não um cartão.',
        });
        return account.id;
    }

    private toResponse(goal: GoalWithRelations, holding?: GoalHolding, withContributions = false) {
        const investmentFlows = holding?.flows ?? [];
        const progress = goalProgress({
            target: goal.targetAmount.toNumber(),
            createdMonth: formatDateOnly(goal.createdAt).slice(0, 7),
            targetMonth: goal.targetDate ? formatDateOnly(goal.targetDate).slice(0, 7) : null,
            thisMonth: currentMonth(),
            movements: [
                ...goal.contributions.map((c) => ({
                    month: formatDateOnly(c.date).slice(0, 7),
                    value: signedValue(c),
                })),
                // Aplicações e resgates nos investimentos ligados contam como aporte e retirada
                ...investmentFlows,
            ],
            // Rendimento dos investimentos ligados (valor de hoje − o que foi aplicado)
            extraSaved: holding ? holding.value - investmentFlows.reduce((sum, f) => sum + f.value, 0) : 0,
        });

        return {
            id: goal.id,
            name: goal.name,
            targetAmount: formatMoney(goal.targetAmount),
            targetDate: goal.targetDate ? formatDateOnly(goal.targetDate) : null,
            color: goal.color,
            status: goal.status,
            completedAt: goal.completedAt,
            notes: goal.notes,
            account: goal.account,
            saved: formatMoney(progress.saved),
            remaining: formatMoney(progress.remaining),
            percent: progress.percent,
            reached: progress.reached,
            pace: formatMoney(progress.pace),
            projectedMonth: progress.projectedMonth,
            monthsLeft: progress.monthsLeft,
            monthlyNeeded: progress.monthlyNeeded === null ? null : formatMoney(progress.monthlyNeeded),
            onTrack: progress.onTrack,
            lastContributionAt: goal.contributions[0] ? formatDateOnly(goal.contributions[0].date) : null,
            investedValue: formatMoney(holding?.value ?? 0),
            investments: holding?.items ?? [],
            createdAt: goal.createdAt,
            ...(withContributions && {
                contributions: goal.contributions.map((c) => ({
                    id: c.id,
                    kind: c.kind,
                    amount: formatMoney(Math.abs(signedValue(c))),
                    date: formatDateOnly(c.date),
                    note: c.note,
                    transactionId: c.transactionId,
                    // A outra conta da transferência (de onde veio / para onde voltou)
                    otherAccount: c.transaction
                        ? c.kind === GoalContributionKind.DEPOSIT
                            ? c.transaction.account
                            : c.transaction.destinationAccount
                        : null,
                })),
            }),
        };
    }
}