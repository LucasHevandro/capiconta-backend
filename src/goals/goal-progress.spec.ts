import { goalProgress } from './goal-progress';

/** X1 do code review: o ritmo da meta estava dentro do service e só era testável com banco. */

const base = { target: 6000, createdMonth: '2026-09', targetMonth: null, thisMonth: '2026-12' };

describe('goalProgress', () => {
    it('saldo, quanto falta e percentual', () => {
        const result = goalProgress({
            ...base,
            movements: [
                { month: '2026-12', value: 1000 },
                { month: '2026-11', value: 1500 },
                { month: '2026-10', value: -500 }, // retirada
            ],
        });

        expect(result).toMatchObject({ saved: 2000, remaining: 4000, percent: 33, reached: false });
    });

    it('ritmo = média dos últimos 3 meses; projeta quando chega no alvo', () => {
        const result = goalProgress({
            ...base,
            movements: [
                { month: '2026-12', value: 1000 },
                { month: '2026-11', value: 1000 },
                { month: '2026-10', value: 1000 },
                { month: '2026-09', value: 1000 }, // fora da janela de 3 meses
            ],
        });

        expect(result.pace).toBe(1000);
        // faltam 2000 a 1000/mês: 2 meses depois de dezembro
        expect(result.projectedMonth).toBe('2027-02');
    });

    it('meta criada este mês: a janela é de 1 mês, não dilui o ritmo', () => {
        const result = goalProgress({
            ...base,
            createdMonth: '2026-12',
            movements: [{ month: '2026-12', value: 600 }],
        });

        expect(result.pace).toBe(600);
    });

    it('aporte anterior à criação da meta estende a janela', () => {
        const result = goalProgress({
            ...base,
            createdMonth: '2026-12',
            movements: [
                { month: '2026-12', value: 300 },
                { month: '2026-11', value: 300 },
            ],
        });

        expect(result.pace).toBe(300); // (300 + 300) / 2 meses
    });

    it('com prazo: meses restantes (contando o atual), quanto por mês e se está no ritmo', () => {
        const result = goalProgress({
            ...base,
            targetMonth: '2027-03',
            movements: [{ month: '2026-12', value: 2000 }],
        });

        expect(result.monthsLeft).toBe(4); // dez, jan, fev, mar
        expect(result.monthlyNeeded).toBe(1000); // 4000 / 4
        // ritmo 2000/3 por mês: 4000 restantes levam 6 meses, passa do prazo
        expect(result.onTrack).toBe(false);
    });

    it('meta atingida: sem projeção, nada a guardar e no prazo', () => {
        const result = goalProgress({
            ...base,
            targetMonth: '2027-03',
            movements: [{ month: '2026-12', value: 6000 }],
        });

        expect(result).toMatchObject({ reached: true, remaining: 0, projectedMonth: null, monthlyNeeded: 0, onTrack: true });
    });

    it('sem ritmo (só retiradas) não projeta data', () => {
        const result = goalProgress({ ...base, movements: [{ month: '2026-12', value: -100 }] });

        expect(result.projectedMonth).toBeNull();
    });

    it('rendimento de investimento ligado conta no guardado, mas não no ritmo', () => {
        const result = goalProgress({
            ...base,
            movements: [
                { month: '2026-12', value: 1000 }, // aplicação no investimento da meta
                { month: '2026-11', value: 1000 },
                { month: '2026-10', value: 1000 },
            ],
            extraSaved: 150,
        });

        expect(result.saved).toBe(3150);
        expect(result.pace).toBe(1000);
        expect(result.remaining).toBe(2850);
    });
});
