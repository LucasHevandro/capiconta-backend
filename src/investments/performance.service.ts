import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { InvestmentOperationKind, Prisma } from '../generated/prisma/client';
import { currentMonth, formatDateOnly, shiftDate, toDateOnly, todayDateOnly } from '../common/month';
import { formatMoney } from '../common/money';
import { InvestmentsService } from './investments.service';
import { EconomicIndexesService } from './economic-indexes.service';
import { addDays } from './fixed-income';
import { cdiCumulative, periodGain, samplePoints, timeWeightedReturns, type Snapshot } from './performance';
import type { PerformancePeriod } from './dto/performance-query.dto';

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/**
 * Fotos diárias da carteira e o gráfico de rentabilidade contra o CDI.
 * A foto sai depois das cotações da B3 (18h40) e do CDI (20h).
 */
@Injectable()
export class PerformanceService implements OnApplicationBootstrap {
    private readonly logger = new Logger(PerformanceService.name);

    constructor(
        private prisma: PrismaService,
        private investments: InvestmentsService,
        private indexes: EconomicIndexesService,
    ) { }

    /** Primeira foto no deploy, para o gráfico não esperar até a noite. */
    onApplicationBootstrap() {
        void this.snapshotAll(true);
    }

    @Cron('30 21 * * *', { timeZone: 'America/Sao_Paulo' })
    scheduled() {
        return this.snapshotAll();
    }

    /** Foto de quem tem investimento. onlyMissing: só quem ainda não tem a foto de hoje. */
    async snapshotAll(onlyMissing = false) {
        const today = todayDateOnly();
        try {
            const users = await this.prisma.investment.findMany({ distinct: ['userId'], select: { userId: true } });
            let taken = 0;
            for (const { userId } of users) {
                if (onlyMissing) {
                    const exists = await this.prisma.portfolioSnapshot.findUnique({
                        where: { userId_date: { userId, date: toDateOnly(today) } },
                        select: { userId: true },
                    });
                    if (exists) continue;
                }
                await this.snapshot(userId, today);
                taken += 1;
            }
            if (taken > 0) this.logger.log(`Fotos da carteira: ${taken}`);
        } catch (error) {
            this.logger.warn(`Não foi possível tirar as fotos da carteira: ${(error as Error).message}`);
        }
    }

    async snapshot(userId: string, date = todayDateOnly()) {
        // Arquivados entram: o aportado líquido conta as operações deles também
        const [list, flows] = await Promise.all([this.investments.findAll(userId, true), this.netContributed(userId)]);
        const value = list.reduce(
            (sum, i) => sum + Number(i.position.value ?? i.position.invested),
            0,
        );
        const data = { value: round2(value), net: round2(flows), takenAt: new Date() };
        await this.prisma.portfolioSnapshot.upsert({
            where: { userId_date: { userId, date: toDateOnly(date) } },
            create: { userId, date: toDateOnly(date), ...data },
            update: data,
        });
    }

    async performance(userId: string, period: PerformancePeriod = '12M') {
        const today = todayDateOnly();
        const start = period === 'ALL' ? null : shiftDate(today, period === '6M' ? -6 : -12);

        // A foto de antes do período é a base (rentabilidade do período começa nela)
        const base = start
            ? await this.prisma.portfolioSnapshot.findFirst({
                where: { userId, date: { lt: toDateOnly(start) } },
                orderBy: { date: 'desc' },
            })
            : null;
        const rows = await this.prisma.portfolioSnapshot.findMany({
            where: { userId, ...(start && { date: { gte: toDateOnly(base ? formatDateOnly(base.date) : start) } }) },
            orderBy: { date: 'asc' },
        });

        if (rows.length === 0) {
            return { since: null, points: [], portfolioReturn: null, cdiReturn: null, percentOfCdi: null, month: null };
        }

        const snapshots: Snapshot[] = rows.map((r) => ({
            date: formatDateOnly(r.date),
            value: r.value.toNumber(),
            net: r.net.toNumber(),
        }));
        const first = snapshots[0].date;
        await this.indexes.ensureFrom(first);
        const series = await this.indexes.load(first);

        const returns = timeWeightedReturns(snapshots);
        const cdi = cdiCumulative(snapshots.map((s) => s.date), series.cdi);
        const points = returns.map((p, i) => ({
            date: p.date,
            portfolio: round2(p.cumulative),
            cdi: round2(cdi[i]),
        }));

        const last = points[points.length - 1];
        const month = this.monthFigures(snapshots, returns);

        return {
            since: first,
            points: samplePoints(points),
            portfolioReturn: last.portfolio,
            cdiReturn: last.cdi,
            percentOfCdi: last.cdi > 0.005 ? Math.round((last.portfolio / last.cdi) * 100) : null,
            month,
        };
    }

    /** Ganho do mês atual: desde a última foto do mês anterior (ou a primeira do mês). */
    private monthFigures(snapshots: Snapshot[], returns: ReturnType<typeof timeWeightedReturns>) {
        const monthStart = `${currentMonth()}-01`;
        const last = snapshots[snapshots.length - 1];
        if (last.date < monthStart) return null;
        const before = [...snapshots].reverse().find((s) => s.date < monthStart);
        const base = before ?? snapshots.find((s) => s.date >= monthStart)!;
        if (base === last) return null;
        const { gain, percent } = periodGain(base, last, returns);
        return { gain: formatMoney(gain), percent: round2(percent), since: before ? addDays(before.date, 1) : base.date };
    }

    /** Aportado líquido: compras/aplicações − vendas/resgates − proventos recebidos. */
    private async netContributed(userId: string) {
        const [ops, incomes] = await Promise.all([
            this.prisma.investmentOperation.groupBy({
                by: ['kind'],
                where: { investment: { userId } },
                _sum: { amount: true },
            }),
            this.prisma.investmentIncome.aggregate({
                where: { investment: { userId } },
                _sum: { amount: true },
            }),
        ]);
        const sum = (kind: InvestmentOperationKind) =>
            ops.find((o) => o.kind === kind)?._sum.amount ?? new Prisma.Decimal(0);
        return sum(InvestmentOperationKind.BUY)
            .minus(sum(InvestmentOperationKind.SELL))
            .minus(incomes._sum.amount ?? 0)
            .toNumber();
    }
}