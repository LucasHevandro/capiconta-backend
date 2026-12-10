import { computePosition } from './position';

describe('computePosition', () => {
    it('sem operações: posição zerada', () => {
        expect(computePosition([])).toEqual({ quantity: 0, averagePrice: 0, cost: 0, realized: 0, oversoldAt: null });
    });

    it('duas compras: preço médio ponderado (ITSA4 do protótipo)', () => {
        const result = computePosition([
            { kind: 'BUY', date: '2026-03-15', quantity: 200, price: 8.9 },
            { kind: 'BUY', date: '2026-07-10', quantity: 200, price: 9.72 },
        ]);
        expect(result).toMatchObject({ quantity: 400, averagePrice: 9.31, cost: 3724, realized: 0 });
    });

    it('taxas da compra entram no preço médio', () => {
        const result = computePosition([{ kind: 'BUY', date: '2026-01-02', quantity: 100, price: 10, fees: 5 }]);
        expect(result).toMatchObject({ averagePrice: 10.05, cost: 1005 });
    });

    it('venda mantém o preço médio e realiza o resultado, descontando a taxa da venda', () => {
        const result = computePosition([
            { kind: 'BUY', date: '2026-03-15', quantity: 200, price: 8.9 },
            { kind: 'BUY', date: '2026-07-10', quantity: 200, price: 9.72 },
            { kind: 'SELL', date: '2026-12-09', quantity: 100, price: 10.45, fees: 2 },
        ]);
        // (10,45 − 9,31) × 100 − 2 = 112
        expect(result).toMatchObject({ quantity: 300, averagePrice: 9.31, cost: 2793, realized: 112 });
    });

    it('venda com prejuízo', () => {
        const result = computePosition([
            { kind: 'BUY', date: '2026-01-02', quantity: 10, price: 50 },
            { kind: 'SELL', date: '2026-02-02', quantity: 4, price: 40 },
        ]);
        expect(result).toMatchObject({ quantity: 6, cost: 300, realized: -40 });
    });

    it('vender tudo zera custo e preço médio; comprar depois recomeça a média', () => {
        const result = computePosition([
            { kind: 'BUY', date: '2026-01-02', quantity: 3, price: 33.33 },
            { kind: 'SELL', date: '2026-02-02', quantity: 3, price: 40 },
            { kind: 'BUY', date: '2026-03-02', quantity: 10, price: 20 },
        ]);
        expect(result).toMatchObject({ quantity: 10, averagePrice: 20, cost: 200, realized: 20.01 });
    });

    it('ordena por data, mesmo recebendo fora de ordem', () => {
        const result = computePosition([
            { kind: 'SELL', date: '2026-05-01', quantity: 50, price: 12 },
            { kind: 'BUY', date: '2026-01-01', quantity: 100, price: 10 },
        ]);
        expect(result).toMatchObject({ quantity: 50, realized: 100, oversoldAt: null });
    });

    it('cripto: quantidade fracionada com 8 casas', () => {
        const result = computePosition([
            { kind: 'BUY', date: '2026-01-10', quantity: 0.0025, price: 400000 },
            { kind: 'BUY', date: '2026-06-10', quantity: 0.0017, price: 450000 },
        ]);
        // custo 1000 + 765 = 1765; média 1765 / 0,0042
        expect(result.quantity).toBe(0.0042);
        expect(result.cost).toBe(1765);
        expect(result.averagePrice).toBeCloseTo(420238.095238, 5);
    });

    it('venda acima da quantidade: avisa a data e não deixa a posição negativa', () => {
        const result = computePosition([
            { kind: 'BUY', date: '2026-01-01', quantity: 10, price: 10 },
            { kind: 'SELL', date: '2026-02-01', quantity: 15, price: 12 },
        ]);
        expect(result).toMatchObject({ quantity: 0, cost: 0, oversoldAt: '2026-02-01', realized: 20 });
    });
});