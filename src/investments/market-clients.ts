/**
 * Cotações de mercado:
 * - B3 (ações, FIIs, ETFs): brapi.dev, GET /api/quote/{ticker}. Sem token só funcionam
 *   PETR4, MGLU3, VALE3 e ITUB4; com o token gratuito, os demais (com atraso).
 * - Cripto: CoinGecko, GET /api/v3/simple/price?ids=…&vs_currencies=brl (chave Demo opcional).
 */

export type QuoteLookup =
    | { status: 'found'; symbol: string; name: string | null; price: number; quotedAt: string }
    | { status: 'not_found' }
    | { status: 'unavailable'; reason: string };

type FetchFn = typeof fetch;

const TIMEOUT_MS = 15_000;

function quotedAtFrom(value: unknown): string {
    if (typeof value === 'number' && Number.isFinite(value)) {
        // Segundos (CoinGecko) ou milissegundos
        return new Date(value < 1e12 ? value * 1000 : value).toISOString();
    }
    if (typeof value === 'string') {
        const time = Date.parse(value);
        if (!Number.isNaN(time)) return new Date(time).toISOString();
    }
    return new Date().toISOString();
}

/** Lê a resposta da brapi (formato de /api/quote e de /api/v2, com os dados em `data`). */
export function parseBrapi(body: unknown, ticker: string): QuoteLookup {
    const results = (body as { results?: unknown })?.results;
    if (!Array.isArray(results) || results.length === 0) return { status: 'not_found' };
    const item = results[0] as Record<string, unknown>;
    const data = (item.data && typeof item.data === 'object' ? item.data : item) as Record<string, unknown>;
    const price = Number(data.regularMarketPrice);
    if (!Number.isFinite(price) || price <= 0) return { status: 'not_found' };
    const name = [data.longName, data.shortName].find((v) => typeof v === 'string' && v.trim() && v !== ticker);
    return {
        status: 'found',
        symbol: typeof item.symbol === 'string' ? item.symbol.toUpperCase() : ticker,
        name: (name as string | undefined)?.trim() ?? null,
        price,
        quotedAt: quotedAtFrom(data.regularMarketTime),
    };
}

export async function fetchB3Quote(ticker: string, token: string | undefined, fetchFn: FetchFn = fetch): Promise<QuoteLookup> {
    let res: Response;
    try {
        res = await fetchFn(`https://brapi.dev/api/quote/${encodeURIComponent(ticker)}`, {
            headers: { Accept: 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (error) {
        return { status: 'unavailable', reason: (error as Error).message };
    }
    if (res.status === 404) return { status: 'not_found' };
    if (!res.ok) {
        const reason =
            res.status === 401 ? 'token da brapi ausente ou inválido (BRAPI_TOKEN)' : `brapi respondeu ${res.status}`;
        return { status: 'unavailable', reason };
    }
    return parseBrapi(await res.json(), ticker);
}

/** Preços em reais de várias moedas; as que não vierem na resposta não existem na CoinGecko. */
export async function fetchCryptoQuotes(
    ids: string[],
    apiKey: string | undefined,
    fetchFn: FetchFn = fetch,
): Promise<Map<string, { price: number; quotedAt: string }>> {
    const result = new Map<string, { price: number; quotedAt: string }>();
    if (ids.length === 0) return result;
    const url =
        'https://api.coingecko.com/api/v3/simple/price' +
        `?ids=${ids.map(encodeURIComponent).join(',')}&vs_currencies=brl&include_last_updated_at=true`;
    const res = await fetchFn(url, {
        headers: { Accept: 'application/json', ...(apiKey && { 'x-cg-demo-api-key': apiKey }) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`CoinGecko respondeu ${res.status}`);
    const body = (await res.json()) as Record<string, { brl?: unknown; last_updated_at?: unknown }>;
    for (const id of ids) {
        const price = Number(body?.[id]?.brl);
        if (Number.isFinite(price) && price > 0) {
            result.set(id, { price, quotedAt: quotedAtFrom(body[id].last_updated_at) });
        }
    }
    return result;
}

/** Moedas mais comuns, com o nome para mostrar (o id da CoinGecko não é amigável). */
export const POPULAR_COINS: { id: string; name: string; symbol: string }[] = [
    { id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC' },
    { id: 'ethereum', name: 'Ethereum', symbol: 'ETH' },
    { id: 'solana', name: 'Solana', symbol: 'SOL' },
    { id: 'ripple', name: 'XRP', symbol: 'XRP' },
    { id: 'binancecoin', name: 'BNB', symbol: 'BNB' },
    { id: 'cardano', name: 'Cardano', symbol: 'ADA' },
    { id: 'dogecoin', name: 'Dogecoin', symbol: 'DOGE' },
    { id: 'tether', name: 'Tether', symbol: 'USDT' },
    { id: 'usd-coin', name: 'USD Coin', symbol: 'USDC' },
];