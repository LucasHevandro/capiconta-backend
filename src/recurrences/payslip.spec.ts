import {
    fixedEarnings,
    payslipAverages,
    payslipDefaults,
    payslipExpected,
    payslipItemsError,
    payslipTotals,
    type PayslipItemRule,
} from './payslip';

/** Salário com holerite: o exemplo do protótipo (bruto 6.000, cinco descontos). */

const item = (over: Partial<PayslipItemRule> & Pick<PayslipItemRule, 'id' | 'kind' | 'mode'>): PayslipItemRule => ({
    name: over.id,
    amount: null,
    percent: null,
    debtId: null,
    ...over,
});

const items: PayslipItemRule[] = [
    item({ id: 'base', kind: 'EARNING', mode: 'FIXED', amount: 6000 }),
    item({ id: 'extra', kind: 'EARNING', mode: 'VARIABLE' }),
    item({ id: 'inss', kind: 'DEDUCTION', mode: 'VARIABLE', amount: 641.51 }),
    item({ id: 'irrf', kind: 'DEDUCTION', mode: 'VARIABLE', amount: 385.1 }),
    item({ id: 'vt', kind: 'DEDUCTION', mode: 'PERCENT', percent: 0.06 }),
    item({ id: 'plano', kind: 'DEDUCTION', mode: 'FIXED', amount: 180 }),
    item({ id: 'consig', kind: 'DEDUCTION', mode: 'FIXED', amount: 380, debtId: 'debt-1' }),
];

describe('payslipDefaults', () => {
    it('fixos pelo cadastro, % sobre os proventos fixos, variáveis pela estimativa sem histórico', () => {
        const values = payslipDefaults(items);

        expect(Object.fromEntries(values)).toEqual({
            base: 6000,
            extra: 0,
            inss: 641.51,
            irrf: 385.1,
            vt: 360,
            plano: 180,
            consig: 380,
        });
    });

    it('com histórico, o variável usa a média em vez da estimativa', () => {
        const values = payslipDefaults(items, new Map([['inss', 685.26], ['extra', 312.5]]));

        expect(values.get('inss')).toBe(685.26);
        expect(values.get('extra')).toBe(312.5);
        // o percentual continua sobre os proventos FIXOS: hora extra não muda o vale-transporte
        expect(values.get('vt')).toBe(360);
    });

    it('percentual arredondado ao centavo', () => {
        const values = payslipDefaults([
            item({ id: 'base', kind: 'EARNING', mode: 'FIXED', amount: 1621.33 }),
            item({ id: 'vt', kind: 'DEDUCTION', mode: 'PERCENT', percent: 0.06 }),
        ]);

        expect(values.get('vt')).toBe(97.28); // 97.2798
    });
});

describe('payslipTotals / payslipExpected', () => {
    it('líquido esperado do protótipo', () => {
        expect(fixedEarnings(items)).toBe(6000);
        expect(payslipExpected(items)).toBe(4053.39);
    });

    it('holerite recebido com hora extra', () => {
        expect(
            payslipTotals([
                { kind: 'EARNING', amount: 6000 },
                { kind: 'EARNING', amount: 312.5 },
                { kind: 'DEDUCTION', amount: 685.26 },
                { kind: 'DEDUCTION', amount: 466.8 },
                { kind: 'DEDUCTION', amount: 360 },
                { kind: 'DEDUCTION', amount: 180 },
                { kind: 'DEDUCTION', amount: 380 },
            ]),
        ).toEqual({ gross: 6312.5, deductions: 2072.06, net: 4240.44 });
    });
});

describe('payslipAverages', () => {
    it('média dos últimos 3 por item, do mais recente para o mais antigo', () => {
        const averages = payslipAverages([
            { recurrenceItemId: 'inss', amount: 700 },
            { recurrenceItemId: 'extra', amount: 300 },
            { recurrenceItemId: 'inss', amount: 650 },
            { recurrenceItemId: 'inss', amount: 600 },
            { recurrenceItemId: 'inss', amount: 100 }, // 4º mais antigo: fora
            { recurrenceItemId: null, amount: 999 }, // item já excluído: fora
        ]);

        expect(Object.fromEntries(averages)).toEqual({ inss: 650, extra: 300 });
    });
});

describe('payslipItemsError', () => {
    const valid = items.map(({ id: _id, ...rest }) => rest);

    it('composição do protótipo é válida', () => {
        expect(payslipItemsError(valid)).toBeNull();
    });

    it.each([
        ['sem provento', valid.filter((i) => i.kind === 'DEDUCTION'), 'pelo menos um provento'],
        ['fixo sem valor', [...valid, { ...valid[5], name: 'Academia', amount: null }], 'Informe o valor de "Academia"'],
        ['percentual em provento', [...valid, { ...valid[4], kind: 'EARNING' as const, name: 'Adicional' }], 'só vale para descontos'],
        ['percentual acima de 100%', [...valid, { ...valid[4], name: 'Teste', percent: 1.5 }], 'entre 0% e 100%'],
        ['provento pagando dívida', [...valid, { ...valid[0], name: 'Bônus', debtId: 'debt-2' }], 'só um desconto pode pagar'],
        ['percentual pagando dívida', [...valid, { ...valid[4], name: 'Pensão', debtId: 'debt-2' }], 'valor fixo ou informado no mês'],
        ['mesma dívida duas vezes', [...valid, { ...valid[6], name: 'Consignado 2' }], 'Cada dívida só pode ser paga'],
        [
            'descontos maiores que os proventos',
            [...valid, { kind: 'DEDUCTION' as const, mode: 'FIXED' as const, name: 'Pensão', amount: 5000, percent: null }],
            'líquido esperado precisa ser maior que zero',
        ],
    ])('%s', (_case, list, message) => {
        expect(payslipItemsError(list)).toContain(message);
    });
});
describe('INSS e IRRF pela tabela', () => {
    const taxed: PayslipItemRule[] = [
        { id: 'base', kind: 'EARNING', mode: 'FIXED', name: 'Salário base', amount: 8000, percent: null },
        { id: 'extra', kind: 'EARNING', mode: 'VARIABLE', name: 'Horas extras', amount: 2000, percent: null },
        { id: 'vt', kind: 'DEDUCTION', mode: 'PERCENT', name: 'Vale-transporte', amount: null, percent: 0.06 },
        { id: 'inss', kind: 'DEDUCTION', mode: 'INSS', name: 'INSS', amount: null, percent: null },
        { id: 'irrf', kind: 'DEDUCTION', mode: 'IRRF', name: 'IRRF', amount: null, percent: null },
    ];

    it('calcula sobre todos os proventos do mês (fixos e variáveis)', () => {
        const defaults = payslipDefaults(taxed, new Map(), { month: '2026-05' });
        // bruto 10.000: INSS no teto, IRRF sem redutor
        expect(defaults.get('inss')).toBe(988.09);
        expect(defaults.get('irrf')).toBe(1569.55);
        // o percentual continua sobre os proventos fixos
        expect(defaults.get('vt')).toBe(480);
    });

    it('a média do variável muda a base dos impostos', () => {
        const defaults = payslipDefaults(taxed, new Map([['extra', 0]]), { month: '2026-05' });
        expect(defaults.get('inss')).toBe(921.51);
        expect(defaults.get('irrf')).toBe(1037.85);
    });

    it('dependentes reduzem o IRRF', () => {
        const defaults = payslipDefaults(taxed, new Map([['extra', 0]]), { month: '2026-05', dependents: 2 });
        expect(defaults.get('irrf')).toBe(933.58);
    });

    it('entra no líquido esperado', () => {
        // 10.000 − 480 − 988,09 − 1.569,55
        expect(payslipExpected(taxed, new Map(), { month: '2026-05' })).toBe(6962.36);
    });

    it.each([
        ['tabela em provento', { kind: 'EARNING' as const, mode: 'INSS' as const }, 'só vale para descontos'],
        ['tabela pagando dívida', { kind: 'DEDUCTION' as const, mode: 'IRRF' as const, debtId: 'debt-1' }, 'não paga dívida'],
        ['duas linhas de INSS', { kind: 'DEDUCTION' as const, mode: 'INSS' as const }, 'Só um desconto pode usar a tabela do INSS'],
    ])('%s', (_case, over, message) => {
        const list = taxed.map(({ id: _id, ...rest }) => rest);
        expect(payslipItemsError([...list, { name: 'Outro', amount: null, percent: null, ...over }])).toContain(message);
    });

    it('composição com tabela é válida', () => {
        expect(payslipItemsError(taxed.map(({ id: _id, ...rest }) => rest))).toBeNull();
    });

    it('provento isento fica fora da base do INSS e do IRRF', () => {
        const withAid: PayslipItemRule[] = [
            ...taxed,
            { id: 'aux', kind: 'EARNING', mode: 'FIXED', name: 'Auxílio home office', amount: 500, percent: null, taxFree: true },
        ];
        const defaults = payslipDefaults(withAid, new Map(), { month: '2026-05' });
        // mesma base de 10.000 do primeiro caso: o auxílio não mexe nos impostos
        expect(defaults.get('inss')).toBe(988.09);
        expect(defaults.get('irrf')).toBe(1569.55);
        // mas entra no líquido (10.500 − VT 510 sobre os fixos − 988,09 − 1.569,55)
        expect(payslipExpected(withAid, new Map(), { month: '2026-05' })).toBe(7432.36);
    });

    it('isenção só vale para provento', () => {
        const list = taxed.map(({ id: _id, ...rest }) => rest);
        const bad = { kind: 'DEDUCTION' as const, mode: 'FIXED' as const, name: 'Plano', amount: 100, percent: null, taxFree: true };
        expect(payslipItemsError([...list, bad])).toContain('só um provento pode ficar fora da base');
    });
});
