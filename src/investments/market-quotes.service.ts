import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { InvestmentKind, Prisma, QuoteSource } from '../generated/prisma/client';
import { fetchB3Quote, fetchCryptoQuotes, POPULAR_COINS, type QuoteLookup } from './market-clients';

export interface StoredQuote {
    price: Prisma.Decimal;
    quotedAt: Date;
    name: string | null;
}

export const quoteSourceOf = (kind: InvestmentKind) =>
    kind === InvestmentKind.CRYPTO ? QuoteSource.CRYPTO : QuoteSource.B3;

export const quoteKey = (source: QuoteSource, symbol: string) => `${source}:${symbol}`;

const STALE_MS = 20 * 60 * 60 * 1000; // 20 h
const B3_PAUSE_MS = 300; // entre um código e outro, para não estourar a cota da brapi
const coinName = (id: string) => POPULAR_COINS.find((c) => c.id === id)?.name ?? null;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Cotações guardadas no banco: a tela da carteira lê daqui, sem chamar a brapi ou a
 * CoinGecko a cada acesso. Atualiza só os códigos que alguém tem na carteira.
 */
@Injectable()
export class MarketQuotesService implements OnApplicationBootstrap {
    private readonly logger = new Logger(MarketQuotesService.name);
    private readonly brapiToken?: string;
    private readonly coingeckoKey?: string;

    constructor(
        private prisma: PrismaService,
        config: ConfigService,
    ) {
        this.brapiToken = config.get<string>('BRAPI_TOKEN') || undefined;
        this.coingeckoKey = config.get<string>('COINGECKO_API_KEY') || undefined;
        if (!this.brapiToken) {
            this.logger.warn('BRAPI_TOKEN não configurado: só PETR4, MGLU3, VALE3 e ITUB4 terão cotação.');
        }
    }

    onApplicationBootstrap() {
        void this.refreshStale();
    }

    /** Fechamento da B3 (a brapi gratuita tem atraso): uma vez por dia útil. */
    @Cron('40 18 * * 1-5', { timeZone: 'America/Sao_Paulo' })
    scheduledB3() {
        return this.refresh(QuoteSource.B3);
    }

    @Cron('15 */4 * * *', { timeZone: 'America/Sao_Paulo' })
    scheduledCrypto() {
        return this.refresh(QuoteSource.CRYPTO);
    }

    /** Busca a cotação agora (cadastro e busca da tela "Novo investimento") e guarda se achar. */
    async lookup(kind: InvestmentKind, symbol: string): Promise<QuoteLookup> {
        if (kind === InvestmentKind.CRYPTO) {
            try {
                const quote = (await fetchCryptoQuotes([symbol], this.coingeckoKey)).get(symbol);
                if (!quote) return { status: 'not_found' };
                const found = { status: 'found' as const, symbol, name: coinName(symbol), ...quote };
                await this.save(QuoteSource.CRYPTO, found);
                return found;
            } catch (error) {
                return { status: 'unavailable', reason: (error as Error).message };
            }
        }

        const result = await fetchB3Quote(symbol, this.brapiToken);
        if (result.status === 'found') await this.save(QuoteSource.B3, { ...result, symbol });
        return result;
    }

    async load(keys: { source: QuoteSource; symbol: string }[]): Promise<Map<string, StoredQuote>> {
        const map = new Map<string, StoredQuote>();
        if (keys.length === 0) return map;
        const rows = await this.prisma.marketQuote.findMany({
            where: { OR: keys.map((k) => ({ source: k.source, symbol: k.symbol })) },
        });
        for (const r of rows) map.set(quoteKey(r.source, r.symbol), { price: r.price, quotedAt: r.quotedAt, name: r.name });
        return map;
    }

    /** Na subida: atualiza o que está velho ou ainda não tem cotação. */
    async refreshStale() {
        for (const source of [QuoteSource.B3, QuoteSource.CRYPTO]) {
            const held = await this.heldSymbols(source);
            const fresh = await this.prisma.marketQuote.findMany({
                where: { source, symbol: { in: held }, updatedAt: { gte: new Date(Date.now() - STALE_MS) } },
                select: { symbol: true },
            });
            const freshSet = new Set(fresh.map((f) => f.symbol));
            await this.refresh(source, held.filter((s) => !freshSet.has(s)));
        }
    }

    async refresh(source: QuoteSource, symbols?: string[]) {
        const list = symbols ?? (await this.heldSymbols(source));
        if (list.length === 0) return;
        let saved = 0;
        try {
            if (source === QuoteSource.CRYPTO) {
                for (let i = 0; i < list.length; i += 50) {
                    const batch = list.slice(i, i + 50);
                    const quotes = await fetchCryptoQuotes(batch, this.coingeckoKey);
                    for (const [symbol, quote] of quotes) {
                        await this.save(source, { symbol, name: coinName(symbol), ...quote });
                        saved += 1;
                    }
                }
            } else {
                for (const [index, symbol] of list.entries()) {
                    if (index > 0) await sleep(B3_PAUSE_MS);
                    const result = await fetchB3Quote(symbol, this.brapiToken);
                    if (result.status === 'found') {
                        await this.save(source, { ...result, symbol });
                        saved += 1;
                    } else if (result.status === 'unavailable') {
                        this.logger.warn(`Cotação de ${symbol} indisponível: ${result.reason}`);
                        if (/BRAPI_TOKEN|429/.test(result.reason)) break; // não adianta seguir
                    }
                }
            }
        } catch (error) {
            this.logger.warn(`Não foi possível atualizar as cotações (${source}): ${(error as Error).message}`);
        }
        if (saved > 0) this.logger.log(`${source}: ${saved} cotações atualizadas`);
    }

    private async save(source: QuoteSource, quote: { symbol: string; name: string | null; price: number; quotedAt: string }) {
        const data = { name: quote.name, price: quote.price, quotedAt: new Date(quote.quotedAt) };
        await this.prisma.marketQuote.upsert({
            where: { source_symbol: { source, symbol: quote.symbol } },
            create: { source, symbol: quote.symbol, ...data },
            update: data,
        });
    }

    /** Códigos que alguém tem em ativo não arquivado. */
    private async heldSymbols(source: QuoteSource) {
        const rows = await this.prisma.investment.findMany({
            where: {
                archived: false,
                ticker: { not: null },
                kind: source === QuoteSource.CRYPTO ? InvestmentKind.CRYPTO : { in: [InvestmentKind.STOCK, InvestmentKind.REIT, InvestmentKind.ETF] },
            },
            distinct: ['ticker'],
            select: { ticker: true },
        });
        return rows.map((r) => r.ticker!);
    }
}