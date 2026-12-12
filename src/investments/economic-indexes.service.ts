import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { EconomicSeries, InvestmentKind } from '../generated/prisma/client';
import { formatDateOnly, toDateOnly, todayDateOnly } from '../common/month';
import { fetchSgs, SGS_CODES, sgsWindows } from './bcb';
import { addDays, type IndexSeries } from './fixed-income';
import { annualizeDaily } from './rates';

const SERIES = [EconomicSeries.CDI, EconomicSeries.IPCA] as const;

/**
 * CDI e IPCA do Banco Central, guardados no banco para calcular a renda fixa sem
 * depender da API a cada tela. Busca só o que falta: do dia seguinte ao último guardado
 * até hoje e, se aparecer aplicação mais antiga que o histórico, o período anterior.
 */
@Injectable()
export class EconomicIndexesService implements OnApplicationBootstrap {
    private readonly logger = new Logger(EconomicIndexesService.name);
    private running: Promise<void> | null = null;

    constructor(private prisma: PrismaService) { }

    /** Na subida, completa o que faltou enquanto a API estava fora (sem segurar o boot). */
    onApplicationBootstrap() {
        void this.syncAll();
    }

    /** O CDI de um dia útil sai na manhã seguinte; o IPCA, por volta do dia 10. */
    @Cron('0 9,13,20 * * 1-5', { timeZone: 'America/Sao_Paulo' })
    scheduledSync() {
        return this.syncAll();
    }

    /** Uma sincronização por vez; quem chega durante uma em andamento espera a mesma. */
    syncAll(since?: string): Promise<void> {
        if (this.running && !since) return this.running;
        const run = (async () => {
            try {
                for (const series of SERIES) await this.sync(series, since);
            } catch (error) {
                this.logger.warn(`Não foi possível atualizar CDI/IPCA: ${(error as Error).message}`);
            }
        })();
        const tracked = run.finally(() => {
            if (this.running === tracked) this.running = null;
        });
        this.running = tracked;
        return tracked;
    }

    /**
     * Garante histórico desde a data (aplicação nova com data antiga). Não falha a requisição
     * se o Banco Central estiver fora: o valor fica sem rendimento até a próxima sincronização.
     */
    async ensureFrom(date: string) {
        const first = await this.prisma.economicIndex.findFirst({
            where: { series: EconomicSeries.CDI },
            orderBy: { date: 'asc' },
            select: { date: true },
        });
        const last = await this.prisma.economicIndex.findFirst({
            where: { series: EconomicSeries.CDI },
            orderBy: { date: 'desc' },
            select: { date: true },
        });
        const stale = !last || formatDateOnly(last.date) < addDays(todayDateOnly(), -5);
        if (!first || date < formatDateOnly(first.date) || stale) await this.syncAll(date);
    }

    /**
     * Último CDI publicado, ao dia e anualizado, para os simuladores. Sem histórico (ninguém tem
     * renda fixa ainda) ou com ele parado há dias, busca os últimos 45 dias antes de responder.
     */
    async latestCdi(): Promise<{ date: string; daily: number; annual: number } | null> {
        const lastCdi = () =>
            this.prisma.economicIndex.findFirst({
                where: { series: EconomicSeries.CDI },
                orderBy: { date: 'desc' },
                select: { date: true, value: true },
            });
        const today = todayDateOnly();
        let last = await lastCdi();
        if (!last || formatDateOnly(last.date) < addDays(today, -5)) {
            await this.syncAll(addDays(today, -45));
            last = await lastCdi();
        }
        if (!last) return null;
        const daily = last.value.toNumber();
        return { date: formatDateOnly(last.date), daily, annual: annualizeDaily(daily) };
    }

    /** Séries a partir de uma data, no formato do cálculo da renda fixa. */
    async load(from: string): Promise<IndexSeries> {
        const [cdi, ipca] = await Promise.all([
            this.prisma.economicIndex.findMany({
                where: { series: EconomicSeries.CDI, date: { gte: toDateOnly(from) } },
                orderBy: { date: 'asc' },
            }),
            this.prisma.economicIndex.findMany({
                where: { series: EconomicSeries.IPCA, date: { gte: toDateOnly(`${from.slice(0, 7)}-01`) } },
                orderBy: { date: 'asc' },
            }),
        ]);
        return {
            cdi: cdi.map((r) => ({ date: formatDateOnly(r.date), value: r.value.toNumber() })),
            ipca: ipca.map((r) => ({ month: formatDateOnly(r.date).slice(0, 7), value: r.value.toNumber() })),
        };
    }

    private async sync(series: EconomicSeries, since?: string) {
        const today = todayDateOnly();
        const [first, last, oldestOperation] = await Promise.all([
            this.prisma.economicIndex.findFirst({ where: { series }, orderBy: { date: 'asc' }, select: { date: true } }),
            this.prisma.economicIndex.findFirst({ where: { series }, orderBy: { date: 'desc' }, select: { date: true } }),
            this.prisma.investmentOperation.findFirst({
                where: { investment: { kind: InvestmentKind.FIXED_INCOME } },
                orderBy: { date: 'asc' },
                select: { date: true },
            }),
        ]);

        const candidates = [since, oldestOperation && formatDateOnly(oldestOperation.date)].filter(Boolean) as string[];
        if (!first && candidates.length === 0) return; // ninguém tem renda fixa ainda
        let needed = candidates.sort()[0] ?? formatDateOnly(first!.date);
        if (series === EconomicSeries.IPCA) needed = `${needed.slice(0, 7)}-01`;

        const ranges: [string, string][] = [];
        if (!first || !last) {
            ranges.push([needed, today]);
        } else {
            const firstDate = formatDateOnly(first.date);
            if (needed < firstDate) ranges.push([needed, addDays(firstDate, -1)]);
            ranges.push([addDays(formatDateOnly(last.date), 1), today]);
        }

        let saved = 0;
        for (const [from, to] of ranges) {
            for (const [start, end] of sgsWindows(from, to)) {
                const points = await fetchSgs(SGS_CODES[series], start, end);
                if (points.length === 0) continue;
                const result = await this.prisma.economicIndex.createMany({
                    data: points.map((p) => ({ series, date: toDateOnly(p.date), value: p.value })),
                    skipDuplicates: true,
                });
                saved += result.count;
            }
        }
        if (saved > 0) this.logger.log(`${series}: ${saved} valores novos do Banco Central`);
    }
}