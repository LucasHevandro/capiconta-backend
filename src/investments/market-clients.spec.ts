import { fetchB3Quote, fetchCryptoQuotes, parseBrapi } from './market-clients';

const reply = (status: number, body: unknown) =>
    (async () => ({ status, ok: status < 400, json: async () => body })) as unknown as typeof fetch;

describe('parseBrapi', () => {
    it('formato de /api/quote', () => {
        expect(
            parseBrapi(
                { results: [{ symbol: 'ITSA4', longName: 'Itaúsa S.A.', shortName: 'ITAUSA PN', regularMarketPrice: 10.45, regularMarketTime: '2026-12-08T21:07:00.000Z' }] },
                'ITSA4',
            ),
        ).toEqual({ status: 'found', symbol: 'ITSA4', name: 'Itaúsa S.A.', price: 10.45, quotedAt: '2026-12-08T21:07:00.000Z' });
    });

    it('formato da v2 (dados em data); nome igual ao código vira null', () => {
        const parsed = parseBrapi(
            { results: [{ symbol: 'PETR4', data: { shortName: 'PETR4', regularMarketPrice: 38.1, regularMarketTime: '2026-12-08T21:00:00Z' } }] },
            'PETR4',
        );
        expect(parsed).toMatchObject({ status: 'found', name: null, price: 38.1 });
    });

    it('sem resultado ou sem preço: não encontrado', () => {
        expect(parseBrapi({ results: [] }, 'XPTO3')).toEqual({ status: 'not_found' });
        expect(parseBrapi({ results: [{ symbol: 'XPTO3', regularMarketPrice: null }] }, 'XPTO3')).toEqual({ status: 'not_found' });
    });
});

describe('fetchB3Quote', () => {
    it('manda o token no cabeçalho', async () => {
        let headers: Record<string, string> = {};
        const fn = (async (_url: string, init: RequestInit) => {
            headers = init.headers as Record<string, string>;
            return { status: 200, ok: true, json: async () => ({ results: [] }) };
        }) as unknown as typeof fetch;
        await fetchB3Quote('ITSA4', 'abc', fn);
        expect(headers.Authorization).toBe('Bearer abc');
    });

    it('404 é código inexistente; 401 e erros de rede são indisponibilidade', async () => {
        await expect(fetchB3Quote('XPTO3', 't', reply(404, {}))).resolves.toEqual({ status: 'not_found' });
        await expect(fetchB3Quote('ITSA4', undefined, reply(401, {}))).resolves.toMatchObject({
            status: 'unavailable',
            reason: expect.stringContaining('BRAPI_TOKEN'),
        });
        const offline = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
        await expect(fetchB3Quote('ITSA4', 't', offline)).resolves.toEqual({ status: 'unavailable', reason: 'offline' });
    });
});

describe('fetchCryptoQuotes', () => {
    it('preço em reais e data em segundos; moeda ausente fica de fora', async () => {
        const quotes = await fetchCryptoQuotes(
            ['bitcoin', 'nao-existe'],
            undefined,
            reply(200, { bitcoin: { brl: 496190.37, last_updated_at: 1796866000 } }),
        );
        expect([...quotes.keys()]).toEqual(['bitcoin']);
        expect(quotes.get('bitcoin')).toEqual({ price: 496190.37, quotedAt: new Date(1796866000 * 1000).toISOString() });
    });

    it('erro da CoinGecko sobe', async () => {
        await expect(fetchCryptoQuotes(['bitcoin'], undefined, reply(429, {}))).rejects.toThrow('429');
    });
});