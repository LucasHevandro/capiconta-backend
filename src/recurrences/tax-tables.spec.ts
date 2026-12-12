import { inssFor, irrfFor, payslipTaxes, taxTableFor } from './tax-tables';

const { table } = taxTableFor('2026-06');

describe('taxTableFor', () => {
    it('acha a tabela de 2026', () => {
        expect(taxTableFor('2026-01')).toMatchObject({ exact: true, table: { from: '2026-01' } });
        expect(taxTableFor('2026-12').exact).toBe(true);
    });

    it('fora do período usa a mais próxima e avisa', () => {
        expect(taxTableFor('2025-11')).toMatchObject({ exact: false, table: { from: '2026-01' } });
        expect(taxTableFor('2027-02')).toMatchObject({ exact: false, table: { from: '2026-01' } });
    });
});

describe('inssFor (2026)', () => {
    it('primeira faixa: 7,5% do salário mínimo', () => {
        expect(inssFor(1621, table)).toBe(121.58);
    });

    it('progressivo por faixa', () => {
        expect(inssFor(3000, table)).toBe(248.6);
        expect(inssFor(5000, table)).toBe(501.51);
        expect(inssFor(6000, table)).toBe(641.51);
    });

    it('para no teto', () => {
        expect(inssFor(8475.55, table)).toBe(988.09);
        expect(inssFor(20000, table)).toBe(988.09);
    });

    it('sem provento, sem INSS', () => {
        expect(inssFor(0, table)).toBe(0);
    });
});

describe('irrfFor (2026)', () => {
    it('exemplo da Receita: 7.607,20 sem deduções usa o simplificado (base 7.000)', () => {
        expect(irrfFor(7607.2, 0, 0, table)).toBe(1016.27);
    });

    it('até R$ 5.000 fica zero com o redutor', () => {
        expect(irrfFor(3000, 248.6, 0, table)).toBe(0);
        expect(irrfFor(5000, 501.51, 0, table)).toBe(0);
    });

    it('entre 5.000 e 7.350: redução parcial', () => {
        // base 5.358,49 → 564,85; redução 978,62 − 0,133145 × 6.000 = 179,75
        expect(irrfFor(6000, 641.51, 0, table)).toBe(385.1);
    });

    it('acima de 7.350: sem redutor', () => {
        expect(irrfFor(10000, 988.09, 0, table)).toBe(1569.55);
    });

    it('dependentes entram quando passam do simplificado', () => {
        expect(irrfFor(8000, 921.51, 0, table)).toBe(1037.85);
        expect(irrfFor(8000, 921.51, 2, table)).toBe(933.58);
    });
});

describe('payslipTaxes', () => {
    it('calcula INSS e IRRF a partir do bruto', () => {
        expect(payslipTaxes(10000, { month: '2026-03' })).toEqual({
            inss: 988.09,
            irrf: 1569.55,
            exact: true,
            tableFrom: '2026-01',
        });
    });

    it('INSS corrigido pela pessoa entra na base do IRRF', () => {
        const taxes = payslipTaxes(10000, { month: '2026-03', inss: 900 });
        expect(taxes.inss).toBe(900);
        // base 9.100 → 2.502,50 − 908,73
        expect(taxes.irrf).toBe(1593.77);
    });
});