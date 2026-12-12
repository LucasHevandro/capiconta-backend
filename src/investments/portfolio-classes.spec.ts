import {
    classAllocation,
    defaultPortfolioClass,
    effectivePortfolioClass,
    storedPortfolioClass,
    targetsError,
} from './portfolio-classes';

describe('defaultPortfolioClass', () => {
    it('segue o tipo do ativo', () => {
        expect(defaultPortfolioClass('FIXED_INCOME', null)).toBe('FIXED_INCOME');
        expect(defaultPortfolioClass('STOCK', 'itsa4')).toBe('STOCKS');
        expect(defaultPortfolioClass('STOCK', 'taee11')).toBe('STOCKS');
        expect(defaultPortfolioClass('ETF', 'bova11')).toBe('STOCKS');
        expect(defaultPortfolioClass('REIT', 'mxrf11')).toBe('REIT');
        expect(defaultPortfolioClass('CRYPTO', 'bitcoin')).toBe('CRYPTO');
    });

    it('BDR e BDR de ETF entram como Internacional', () => {
        expect(defaultPortfolioClass('STOCK', 'aapl34')).toBe('INTERNATIONAL');
        expect(defaultPortfolioClass('STOCK', 'MSFT34')).toBe('INTERNATIONAL');
        expect(defaultPortfolioClass('STOCK', 'roxo34')).toBe('INTERNATIONAL');
        expect(defaultPortfolioClass('ETF', 'bivb39')).toBe('INTERNATIONAL');
        expect(defaultPortfolioClass('STOCK', 'petr3')).toBe('STOCKS');
    });
});

describe('classe escolhida', () => {
    it('a escolha vence a padrão', () => {
        expect(effectivePortfolioClass({ kind: 'ETF', ticker: 'ivvb11', portfolioClass: 'INTERNATIONAL' })).toBe(
            'INTERNATIONAL',
        );
        expect(effectivePortfolioClass({ kind: 'ETF', ticker: 'ivvb11', portfolioClass: null })).toBe('STOCKS');
    });

    it('não guarda a escolha igual à padrão', () => {
        expect(storedPortfolioClass('ETF', 'ivvb11', 'INTERNATIONAL')).toBe('INTERNATIONAL');
        expect(storedPortfolioClass('ETF', 'ivvb11', 'STOCKS')).toBeNull();
        expect(storedPortfolioClass('STOCK', 'aapl34', 'INTERNATIONAL')).toBeNull();
        expect(storedPortfolioClass('STOCK', 'aapl34', null)).toBeNull();
    });
});

describe('targetsError', () => {
    it('aceita soma 100 e lista vazia', () => {
        expect(targetsError([])).toBeNull();
        expect(
            targetsError([
                { class: 'FIXED_INCOME', percent: 40 },
                { class: 'STOCKS', percent: 33.33 },
                { class: 'REIT', percent: 26.67 },
            ]),
        ).toBeNull();
    });

    it('recusa soma diferente de 100, repetida e fora da faixa', () => {
        expect(targetsError([{ class: 'STOCKS', percent: 60 }, { class: 'REIT', percent: 30 }])).toBe(
            'Os percentuais somam 90%. A soma precisa ser 100%.',
        );
        expect(targetsError([{ class: 'STOCKS', percent: 50 }, { class: 'STOCKS', percent: 50 }])).toBe(
            'Cada classe aparece uma vez só.',
        );
        expect(targetsError([{ class: 'STOCKS', percent: 120 }, { class: 'REIT', percent: -20 }])).toBe(
            'Cada percentual fica entre 0% e 100%.',
        );
    });
});

describe('classAllocation', () => {
    it('traz as cinco classes, com a meta de cada uma', () => {
        const result = classAllocation(
            [
                { class: 'FIXED_INCOME', value: 6000 },
                { class: 'STOCKS', value: 3000 },
                { class: 'STOCKS', value: 1000 },
            ],
            [
                { class: 'FIXED_INCOME', percent: 50 },
                { class: 'STOCKS', percent: 30 },
                { class: 'INTERNATIONAL', percent: 20 },
            ],
        );
        expect(result).toEqual([
            { class: 'FIXED_INCOME', value: 6000, percent: 60, target: 50 },
            { class: 'STOCKS', value: 4000, percent: 40, target: 30 },
            { class: 'REIT', value: 0, percent: 0, target: 0 },
            { class: 'INTERNATIONAL', value: 0, percent: 0, target: 20 },
            { class: 'CRYPTO', value: 0, percent: 0, target: 0 },
        ]);
    });

    it('sem carteira ideal, a meta vem null', () => {
        const result = classAllocation([], []);
        expect(result.every((c) => c.target === null && c.percent === 0)).toBe(true);
    });
});