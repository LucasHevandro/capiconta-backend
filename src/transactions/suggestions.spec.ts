import { normalizeDescription, pickShortcuts, rankSuggestions, type HistoryRow } from './suggestions';

const row = (over: Partial<HistoryRow>): HistoryRow => ({
    type: 'EXPENSE',
    description: 'Café',
    categoryId: 'cat-food',
    accountId: 'nubank',
    destinationAccountId: null,
    amount: 8,
    date: '2026-12-10',
    ...over,
});

describe('normalizeDescription', () => {
    it('ignora acento, caixa e espaços', () => {
        expect(normalizeDescription('  Café  da Manhã ')).toBe('cafe da manha');
    });
});

describe('rankSuggestions', () => {
    const today = '2026-12-12';
    const rows: HistoryRow[] = [
        row({ date: '2026-12-11' }),
        row({ description: 'Mercado', categoryId: 'cat-market', amount: 182.4, date: '2026-12-09' }),
        row({ description: 'cafe', date: '2026-12-08' }),
        row({ date: '2026-12-05', amount: 9.5 }),
        row({ description: 'Mercado', categoryId: 'cat-market', amount: 96.1, date: '2026-11-25' }),
        row({ date: '2026-10-02' }),
        row({ description: 'Uber', categoryId: 'cat-transport', amount: 23, date: '2026-09-01' }),
    ];

    it('junta a mesma descrição escrita de jeitos diferentes e ordena pelo uso recente', () => {
        const ranked = rankSuggestions(rows, today);
        expect(ranked.map((s) => s.description)).toEqual(['Café', 'Mercado', 'Uber']);
        expect(ranked[0]).toMatchObject({ count: 4, amount: 8, sameAmount: true, lastDate: '2026-12-11' });
    });

    it('valor que varia não salva direto', () => {
        const market = rankSuggestions(rows, today).find((s) => s.description === 'Mercado');
        expect(market).toMatchObject({ count: 2, sameAmount: false, amount: 182.4 });
    });

    it('conta diferente vira outra sugestão', () => {
        const ranked = rankSuggestions([...rows, row({ accountId: 'itau', date: '2026-12-01' })], today);
        expect(ranked.filter((s) => s.description === 'Café')).toHaveLength(2);
    });

    it('atalhos só com 3 ou mais repetições', () => {
        expect(pickShortcuts(rankSuggestions(rows, today)).map((s) => s.description)).toEqual(['Café']);
    });
});