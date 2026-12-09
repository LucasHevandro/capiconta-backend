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