import { cleanForExport, exportFileName } from './data-export';

describe('cleanForExport', () => {
    it('tira userId em qualquer nível e mantém o resto', () => {
        const date = new Date('2026-12-01T00:00:00Z');
        const decimal = { toJSON: () => '12.50', value: 12.5 };
        const result = cleanForExport({
            id: 'a1',
            userId: 'u1',
            date,
            amount: decimal,
            items: [{ id: 'i1', userId: 'u1', name: 'Salário' }],
            category: null,
        });
        expect(result).toEqual({
            id: 'a1',
            date,
            amount: decimal,
            items: [{ id: 'i1', name: 'Salário' }],
            category: null,
        });
        expect(JSON.parse(JSON.stringify(result)).amount).toBe('12.50');
    });
});

describe('exportFileName', () => {
    it('leva a data do dia', () => {
        expect(exportFileName(new Date('2026-12-13T15:00:00Z'))).toBe('capiconta-dados-2026-12-13.json');
    });
});