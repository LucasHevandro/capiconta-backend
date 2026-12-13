import { importPlan } from './statement-import';

const row = (over: Partial<{ date: string; type: string; amount: number; description: string }> = {}) => ({
    date: '2026-12-05',
    type: 'EXPENSE',
    amount: 6,
    description: 'Café',
    ...over,
});

describe('importPlan', () => {
    it('pula o que já existe, sem ligar para acento e maiúsculas', () => {
        expect(importPlan([row({ description: 'CAFE' })], [row(), row({ amount: 7 }), row({ date: '2026-12-06' })])).toEqual([
            false,
            true,
            true,
        ]);
    });

    it('iguais repetidas contam uma a uma', () => {
        expect(importPlan([row()], [row(), row()])).toEqual([false, true]);
        expect(importPlan([], [row(), row()])).toEqual([true, true]);
    });

    it('entrada e saída do mesmo valor são diferentes', () => {
        expect(importPlan([row({ type: 'INCOME' })], [row()])).toEqual([true]);
    });
});