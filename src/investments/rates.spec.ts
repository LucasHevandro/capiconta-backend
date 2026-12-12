import { annualizeDaily, poupancaAnnual } from './rates';

describe('annualizeDaily', () => {
    it('CDI diário vira taxa ao ano em 252 dias úteis', () => {
        expect(annualizeDaily(0.055131)).toBe(14.9);
        expect(annualizeDaily(0.054266)).toBe(14.65);
    });

    it('zero continua zero', () => {
        expect(annualizeDaily(0)).toBe(0);
    });
});

describe('poupancaAnnual', () => {
    it('0,5% ao mês dá 6,17% ao ano (sem a TR)', () => {
        expect(poupancaAnnual()).toBe(6.17);
    });
});