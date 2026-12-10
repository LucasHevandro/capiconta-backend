import { fetchSgs, parseSgs, sgsWindows } from './bcb';

describe('parseSgs', () => {
    it('converte datas e valores e ignora linhas ruins', () => {
        expect(
            parseSgs([
                { data: '08/12/2026', valor: '0.050788' },
                { data: '01/10/2026', valor: '-0.32' },
                { data: 'x', valor: '1' },
                { data: '09/12/2026', valor: '' },
            ]),
        ).toEqual([
            { date: '2026-12-08', value: 0.050788 },
            { date: '2026-10-01', value: -0.32 },
        ]);
        expect(parseSgs({ erro: 'x' })).toEqual([]);
    });
});

describe('sgsWindows', () => {
    it('janela única quando cabe', () => {
        expect(sgsWindows('2026-01-01', '2026-12-09')).toEqual([['2026-01-01', '2026-12-09']]);
    });

    it('divide períodos longos sem buracos', () => {
        const w = sgsWindows('2010-01-01', '2026-12-09');
        expect(w.length).toBe(2);
        expect(w[0][0]).toBe('2010-01-01');
        expect(w[1][1]).toBe('2026-12-09');
        const next = new Date(Date.parse(`${w[0][1]}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
        expect(w[1][0]).toBe(next);
    });

    it('intervalo vazio', () => {
        expect(sgsWindows('2026-12-10', '2026-12-09')).toEqual([]);
    });
});

describe('fetchSgs', () => {
    const fake = (status: number, body: unknown) =>
        (async () => ({ status, ok: status < 400, json: async () => body })) as unknown as typeof fetch;

    it('monta a URL com datas brasileiras', async () => {
        let called = '';
        const fn = (async (url: string) => {
            called = url;
            return { status: 200, ok: true, json: async () => [] };
        }) as unknown as typeof fetch;
        await fetchSgs(12, '2026-12-01', '2026-12-09', fn);
        expect(called).toContain('bcdata.sgs.12/dados?formato=json&dataInicial=01/12/2026&dataFinal=09/12/2026');
    });

    it('404 vira vazio; outro erro sobe', async () => {
        await expect(fetchSgs(12, '2026-12-05', '2026-12-06', fake(404, null))).resolves.toEqual([]);
        await expect(fetchSgs(12, '2026-12-01', '2026-12-09', fake(500, null))).rejects.toThrow('500');
    });
});