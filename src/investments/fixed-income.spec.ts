import { addDays, createAccrual, irRateFor, taxesOn, valueFixedIncome, type IndexSeries } from './fixed-income';

/** CDI constante em todos os dias de semana do intervalo. */
function cdiSeries(from: string, to: string, value: number): IndexSeries['cdi'] {
    const list: IndexSeries['cdi'] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
        const day = new Date(`${d}T00:00:00Z`).getUTCDay();
        if (day !== 0 && day !== 6) list.push({ date: d, value });
    }
    return list;
}

const empty: IndexSeries = { cdi: [], ipca: [] };

describe('tabela de impostos', () => {
    it('IR regressivo por prazo', () => {
        expect([0, 180, 181, 360, 361, 720, 721].map(irRateFor)).toEqual([22.5, 22.5, 20, 20, 17.5, 17.5, 15]);
    });

    it('IOF só nos primeiros 29 dias; IR sobre o rendimento sem o IOF', () => {
        // 10 dias: IOF 66% de 100 = 66; IR 22,5% de 34 = 7,65
        const t = taxesOn(100, 10, false);
        expect(t.iof).toBeCloseTo(66);
        expect(t.ir).toBeCloseTo(7.65);
        expect(taxesOn(100, 30, false)).toEqual({ iof: 0, ir: 22.5 });
        expect(taxesOn(100, 30, true)).toEqual({ iof: 0, ir: 0 });
        expect(taxesOn(-5, 400, false)).toEqual({ iof: 0, ir: 0 });
    });
});

describe('createAccrual', () => {
    it('CDI: multiplica os dias úteis do intervalo (fim não entra), na proporção contratada', () => {
        const series = { cdi: cdiSeries('2026-12-01', '2026-12-08', 0.05), ipca: [] };
        // 01..07: 01,02,03,04,07 = 5 dias úteis
        expect(createAccrual({ indexer: 'CDI', rate: 100, taxExempt: false }, series)('2026-12-01', '2026-12-08'))
            .toBeCloseTo(Math.pow(1.0005, 5), 12);
        expect(createAccrual({ indexer: 'CDI', rate: 110, taxExempt: false }, series)('2026-12-01', '2026-12-08'))
            .toBeCloseTo(Math.pow(1.00055, 5), 12);
    });

    it('prefixado: 252 dias úteis rendem a taxa do ano; sem CDI publicado conta dias de semana', () => {
        const accrual = createAccrual({ indexer: 'PREFIXED', rate: 12, taxExempt: false }, empty);
        // 2026-01-05 (segunda) + 52 semanas + 2 dias = 262 dias de semana; usa 252 de outra forma:
        const series = { cdi: cdiSeries('2026-01-01', '2027-12-31', 0.04).slice(0, 253), ipca: [] };
        const withCalendar = createAccrual({ indexer: 'PREFIXED', rate: 12, taxExempt: false }, series);
        expect(withCalendar(series.cdi[0].date, series.cdi[252].date)).toBeCloseTo(1.12, 10);
        // Semana cheia sem CDI: 5 dias úteis
        expect(accrual('2026-12-07', '2026-12-14')).toBeCloseTo(Math.pow(1.12, 5 / 252), 12);
    });

    it('IPCA+: mês publicado proporcional aos dias, mês sem índice usa o último', () => {
        const series: IndexSeries = { cdi: [], ipca: [{ month: '2026-10', value: 0.5 }] };
        const accrual = createAccrual({ indexer: 'IPCA', rate: 0.0001, taxExempt: false }, series);
        // Outubro inteiro (31 dias) + novembro inteiro (30) com 0,5% cada; taxa real ~0
        expect(accrual('2026-10-01', '2026-12-01')).toBeCloseTo(1.005 * 1.005, 5);
        // Meio outubro: 0,5% ^ (16/31)
        expect(accrual('2026-10-16', '2026-11-01')).toBeCloseTo(Math.pow(1.005, 16 / 31), 5);
    });
});

describe('valueFixedIncome', () => {
    const cdb = { indexer: 'CDI' as const, rate: 100, taxExempt: false };
    const series = { cdi: cdiSeries('2025-01-01', '2026-12-08', 0.05), ipca: [] };

    it('uma aplicação: bruto, IR pela faixa do prazo, líquido e próxima queda da alíquota', () => {
        const v = valueFixedIncome([{ kind: 'BUY', date: '2026-02-10', amount: 10000 }], cdb, series, '2026-12-09');
        const factor = createAccrual(cdb, series)('2026-02-10', '2026-12-09');

        expect(v.invested).toBe(10000);
        expect(v.gross).toBeCloseTo(10000 * factor, 2);
        expect(v.irRate).toBe(20); // 302 dias
        expect(v.ir).toBeCloseTo(v.gain * 0.2, 1);
        expect(v.iof).toBe(0);
        expect(v.net).toBeCloseTo(v.gross - v.ir, 2);
        expect(v.nextIrDrop).toEqual({ date: '2027-02-06', rate: 17.5 }); // 10/02/2026 + 361 dias
        expect(v.ratesUntil).toBe('2026-12-08');
    });

    it('isento: sem IR, alíquota 0 e sem próxima queda', () => {
        const v = valueFixedIncome([{ kind: 'BUY', date: '2026-02-10', amount: 1000 }], { ...cdb, taxExempt: true }, series, '2026-12-09');
        expect(v).toMatchObject({ ir: 0, irRate: 0, nextIrDrop: null });
        expect(v.net).toBe(v.gross);
    });

    it('resgate sai da aplicação mais antiga primeiro; resgate total zera', () => {
        const ops = [
            { kind: 'BUY' as const, date: '2025-01-02', amount: 1000 },
            { kind: 'BUY' as const, date: '2026-11-02', amount: 1000 },
        ];
        const before = valueFixedIncome(ops, cdb, series, '2026-12-01');
        // Líquido da primeira aplicação em 01/12: resgata exatamente ela
        const firstNet = valueFixedIncome([ops[0]], cdb, series, '2026-12-01').net;
        const after = valueFixedIncome([...ops, { kind: 'SELL', date: '2026-12-01', amount: firstNet }], cdb, series, '2026-12-01');

        expect(after.invested).toBeCloseTo(1000, 1);
        expect(after.irRate).toBe(22.5); // sobrou só a aplicação recente
        expect(after.oversoldAt).toBeNull();

        const all = valueFixedIncome([...ops, { kind: 'SELL', date: '2026-12-01', amount: before.net }], cdb, series, '2026-12-01');
        expect(all).toMatchObject({ invested: 0, gross: 0, net: 0, irRate: null });
    });

    it('resgate parcial reduz o principal na proporção do líquido', () => {
        const ops = [{ kind: 'BUY' as const, date: '2025-06-02', amount: 2000 }];
        const full = valueFixedIncome(ops, cdb, series, '2026-12-01');
        const half = valueFixedIncome([...ops, { kind: 'SELL', date: '2026-12-01', amount: full.net / 2 }], cdb, series, '2026-12-01');
        expect(half.invested).toBeCloseTo(1000, 2);
        expect(Math.abs(half.net - full.net / 2)).toBeLessThanOrEqual(0.01);
    });

    it('resgate maior que o disponível marca a data', () => {
        const v = valueFixedIncome(
            [
                { kind: 'BUY', date: '2026-01-05', amount: 100 },
                { kind: 'SELL', date: '2026-03-02', amount: 500 },
            ],
            cdb,
            series,
            '2026-12-09',
        );
        expect(v.oversoldAt).toBe('2026-03-02');
        expect(v.invested).toBe(0);
    });

    it('aplicação de poucos dias paga IOF', () => {
        const v = valueFixedIncome([{ kind: 'BUY', date: '2026-11-29', amount: 10000 }], cdb, series, '2026-12-09');
        expect(v.iof).toBeGreaterThan(0); // 10 dias: 66% do rendimento
        expect(v.iof).toBeCloseTo(v.gain * 0.66, 1);
    });
});