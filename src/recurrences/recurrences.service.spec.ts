import { Prisma } from '../generated/prisma/client';
import { RecurrencesService } from './recurrences.service';

/**
 * D1 do code review: a previsão chamava o findAll uma vez por mês (até 24 meses × 3
 * consultas, cada uma com o histórico das contas variáveis). Agora é uma rodada só.
 */

const D = (v: number) => new Prisma.Decimal(v);

const recurrence = (overrides: object) => ({
    type: 'EXPENSE',
    kind: 'SIMPLE',
    description: 'Conta',
    amount: D(100),
    variable: false,
    dayOfMonth: 10,
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: null,
    active: true,
    account: null,
    category: null,
    items: [],
    ...overrides,
});

function setup(extra: object[] = [], payslipHistory: object[] = []) {
    const prisma = {
        recurrence: {
            findMany: jest.fn().mockResolvedValue([
                recurrence({ id: 'aluguel', description: 'Aluguel', amount: D(1500) }),
                recurrence({ id: 'luz', description: 'Luz', variable: true }),
                ...extra,
            ]),
        },
        transaction: {
            findMany: jest.fn(({ select }: { select: { referenceMonth?: boolean } }) =>
                Promise.resolve(
                    select.referenceMonth
                        ? // lançamentos dos meses pedidos
                        [{ id: 't1', recurrenceId: 'aluguel', referenceMonth: '2026-12', amount: D(1500), date: new Date('2026-12-05T00:00:00.000Z'), paid: true, payslipLines: [] }]
                        : // histórico da conta variável, do mais recente para o mais antigo
                        [180, 120, 150, 999].map((v) => ({ recurrenceId: 'luz', amount: D(v) })),
                ),
            ),
        },
        payslipLine: {
            findMany: jest.fn().mockResolvedValue(payslipHistory),
        },
    };
    const service = new RecurrencesService(prisma as never, {} as never, {} as never, {} as never);
    return { service, prisma };
}

describe('RecurrencesService.findForMonths', () => {
    it('busca tudo uma vez, qualquer que seja o número de meses', async () => {
        const { service, prisma } = setup();
        const months = Array.from({ length: 24 }, (_, i) => `${2026 + Math.floor((11 + i) / 12)}-${String(((11 + i) % 12) + 1).padStart(2, '0')}`);

        const result = await service.findForMonths('u1', months);

        expect(result.size).toBe(24);
        expect(prisma.recurrence.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.transaction.findMany).toHaveBeenCalledTimes(2);
        // sem holerite, nem busca o histórico das linhas
        expect(prisma.payslipLine.findMany).not.toHaveBeenCalled();
    });

    it('cada mês mostra o próprio lançamento e a média das 3 últimas da variável', async () => {
        const { service } = setup();

        const result = await service.findForMonths('u1', ['2026-12', '2027-01']);
        const [aluguelDez, luzDez] = result.get('2026-12')!;
        const [aluguelJan] = result.get('2027-01')!;

        expect(aluguelDez.occurrence.transaction?.id).toBe('t1');
        expect(aluguelJan.occurrence.transaction).toBeNull();
        expect(luzDez.expectedAmount).toBe('150.00'); // (180 + 120 + 150) / 3
    });
});

describe('salário com holerite', () => {
    const item = (id: string, kind: string, mode: string, values: { amount?: number; percent?: number } = {}) => ({
        id,
        kind,
        mode,
        name: id,
        amount: values.amount === undefined ? null : D(values.amount),
        percent: values.percent === undefined ? null : D(values.percent),
        debtId: null,
        debt: null,
        sortOrder: 0,
    });

    const salario = recurrence({
        id: 'salario',
        type: 'INCOME',
        kind: 'PAYSLIP',
        description: 'Salário',
        amount: D(4053.39),
        dayOfMonth: 5,
        items: [
            item('base', 'EARNING', 'FIXED', { amount: 6000 }),
            item('inss', 'DEDUCTION', 'VARIABLE', { amount: 641.51 }),
            item('vt', 'DEDUCTION', 'PERCENT', { percent: 0.06 }),
        ],
    });

    it('sem holerites anteriores, o líquido esperado usa a estimativa dos variáveis', async () => {
        const { service } = setup([salario]);

        const [, , salary] = (await service.findForMonths('u1', ['2026-12'])).get('2026-12')!;

        expect(salary.expectedAmount).toBe('4998.49'); // 6000 − 641,51 − 360
        expect(salary.items.map((i) => [i.id, i.suggested])).toEqual([
            ['base', '6000.00'],
            ['inss', '641.51'],
            ['vt', '360.00'],
        ]);
        expect(salary.items[2].percent).toBe(6);
    });

    it('com holerites anteriores, os variáveis entram pela média dos últimos 3', async () => {
        const history = [700, 650, 600, 100].map((v) => ({ recurrenceItemId: 'inss', amount: D(v) }));
        const { service, prisma } = setup([salario], history);

        const [, , salary] = (await service.findForMonths('u1', ['2026-12'])).get('2026-12')!;

        expect(prisma.payslipLine.findMany).toHaveBeenCalledTimes(1);
        expect(salary.items[1].suggested).toBe('650.00');
        expect(salary.expectedAmount).toBe('4990.00'); // 6000 − 650 − 360
    });
});