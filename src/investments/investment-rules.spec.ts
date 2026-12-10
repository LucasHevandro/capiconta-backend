import { formatQuantity, normalizeTicker, operationValues } from './investment-rules';

describe('normalizeTicker', () => {
    it('bolsa: maiúsculas e sem o F do fracionário', () => {
        expect(normalizeTicker('STOCK', ' itsa4 ')).toBe('ITSA4');
        expect(normalizeTicker('STOCK', 'ITSA4F')).toBe('ITSA4');
        expect(normalizeTicker('REIT', 'mxrf11')).toBe('MXRF11');
        expect(normalizeTicker('ETF', 'IVVB11')).toBe('IVVB11');
    });

    it('bolsa: recusa código fora do padrão da B3', () => {
        expect(() => normalizeTicker('STOCK', 'PETR')).toThrow('não parece um código da B3');
        expect(() => normalizeTicker('STOCK', 'ITAU-4')).toThrow();
        expect(() => normalizeTicker('STOCK', '')).toThrow('Informe o código');
    });

    it('cripto: id da CoinGecko em minúsculas', () => {
        expect(normalizeTicker('CRYPTO', 'Bitcoin')).toBe('bitcoin');
        expect(normalizeTicker('CRYPTO', 'usd-coin')).toBe('usd-coin');
        expect(() => normalizeTicker('CRYPTO', undefined)).toThrow('Escolha a moeda');
    });

    it('renda fixa: sem código', () => {
        expect(normalizeTicker('FIXED_INCOME', undefined)).toBeNull();
        expect(normalizeTicker('FIXED_INCOME', '  ')).toBeNull();
        expect(() => normalizeTicker('FIXED_INCOME', 'CDB1')).toThrow('Renda fixa não tem código');
    });
});

describe('operationValues', () => {
    it('renda fixa: usa o valor informado', () => {
        expect(operationValues('FIXED_INCOME', 'BUY', { amount: 5000 })).toEqual({
            amount: 5000, quantity: null, price: null, fees: 0,
        });
    });

    it('renda fixa: recusa quantidade/preço e exige valor', () => {
        expect(() => operationValues('FIXED_INCOME', 'BUY', { amount: 10, quantity: 1 })).toThrow('só o valor');
        expect(() => operationValues('FIXED_INCOME', 'SELL', {})).toThrow('valor resgatado');
    });

    it('compra: quantidade × preço + taxas', () => {
        expect(operationValues('STOCK', 'BUY', { quantity: 100, price: 10.45, fees: 2.5 })).toEqual({
            amount: 1047.5, quantity: 100, price: 10.45, fees: 2.5,
        });
    });

    it('venda: quantidade × preço − taxas', () => {
        expect(operationValues('STOCK', 'SELL', { quantity: 100, price: 10.45, fees: 2.5 }).amount).toBe(1042.5);
    });

    it('cripto: arredonda o total para centavos', () => {
        // 0,0042 × 496.190,37 = 2.084,0
        expect(operationValues('CRYPTO', 'BUY', { quantity: 0.0042, price: 496190.37 }).amount).toBe(2084);
        expect(operationValues('CRYPTO', 'BUY', { quantity: 0.00123456, price: 333333.33 }).amount).toBe(411.52);
    });

    it('bolsa: exige quantidade e preço; não aceita valor solto', () => {
        expect(() => operationValues('STOCK', 'BUY', { quantity: 10 })).toThrow('quantidade e o preço');
        expect(() => operationValues('STOCK', 'BUY', { amount: 100 })).toThrow('valor total é calculado');
    });

    it('venda com taxa maior que o valor', () => {
        expect(() => operationValues('STOCK', 'SELL', { quantity: 1, price: 1, fees: 5 })).toThrow('taxas são maiores');
    });
});

describe('formatQuantity', () => {
    it('tira zeros sobrando', () => {
        expect(formatQuantity(100)).toBe('100');
        expect(formatQuantity(0.0042)).toBe('0.0042');
        expect(formatQuantity(10.5)).toBe('10.5');
        expect(formatQuantity(0.00000001)).toBe('0.00000001');
        expect(formatQuantity(0)).toBe('0');
    });
});