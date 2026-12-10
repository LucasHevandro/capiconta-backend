import { cdiCumulative, periodGain, samplePoints, timeWeightedReturns } from './performance';

describe('timeWeightedReturns', () => {
    it('aporte no meio não vira ganho', () => {
        const points = timeWeightedReturns([
            { date: '2026-12-01', value: 1000, net: 1000 },
            { date: '2026-12-02', value: 1010, net: 1000 }, // +1%
            { date: '2026-12-03', value: 2030.1, net: 2000 }, // aportou 1000; +1% sobre 2010
        ]);
        expect(points[0]).toEqual({ date: '2026-12-01', cumulative: 0 });
        expect(points[1].cumulative).toBeCloseTo(1, 10);
        expect(points[2].cumulative).toBeCloseTo(2.01, 10); // 1,01 × 1,01
    });

    it('resgate e provento saem sem virar perda', () => {
        const points = timeWeightedReturns([
            { date: '2026-12-01', value: 1000, net: 1000 },
            { date: '2026-12-02', value: 505, net: 500 }, // resgatou 500; +1% sobre 500
        ]);
        expect(points[1].cumulative).toBeCloseTo(1, 10);
    });

    it('carteira zerada não divide por zero', () => {
        const points = timeWeightedReturns([
            { date: '2026-12-01', value: 0, net: 0 },
            { date: '2026-12-02', value: 1000, net: 1000 },
            { date: '2026-12-03', value: 1100, net: 1000 },
        ]);
        expect(points.map((p) => Math.round(p.cumulative * 100) / 100)).toEqual([0, 0, 10]);
    });

    it('vazio', () => {
        expect(timeWeightedReturns([])).toEqual([]);
    });
});

describe('cdiCumulative', () => {
    it('acumula os dias úteis antes de cada data', () => {
        const cdi = [
            { date: '2026-11-30', value: 0.05 }, // antes da primeira data: ignora
            { date: '2026-12-01', value: 0.05 },
            { date: '2026-12-02', value: 0.05 },
            { date: '2026-12-03', value: 0.05 },
        ];
        const result = cdiCumulative(['2026-12-01', '2026-12-02', '2026-12-04'], cdi);
        expect(result[0]).toBe(0);
        expect(result[1]).toBeCloseTo(0.05, 10);
        expect(result[2]).toBeCloseTo((Math.pow(1.0005, 3) - 1) * 100, 10);
    });
});

describe('samplePoints', () => {
    it('mantém primeiro e último', () => {
        const list = Array.from({ length: 365 }, (_, i) => i);
        const sampled = samplePoints(list, 120);
        expect(sampled.length).toBeLessThanOrEqual(121);
        expect(sampled[0]).toBe(0);
        expect(sampled[sampled.length - 1]).toBe(364);
    });
});

describe('periodGain', () => {
    it('ganho do mês desconta o aporte', () => {
        const snaps = [
            { date: '2026-11-30', value: 1000, net: 1000 },
            { date: '2026-12-05', value: 1010, net: 1000 },
            { date: '2026-12-09', value: 2030.1, net: 2000 },
        ];
        const returns = timeWeightedReturns(snaps);
        const { gain, percent } = periodGain(snaps[0], snaps[2], returns);
        expect(gain).toBeCloseTo(30.1, 6);
        expect(percent).toBeCloseTo(2.01, 6);
    });
});