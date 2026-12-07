import { Prisma } from '../generated/prisma/client';
import { RecurrencesService } from './recurrences.service';

/**
 * D1 do code review: a previsão chamava o findAll uma vez por mês (até 24 meses × 3
 * consultas, cada uma com o histórico das contas variáveis). Agora é uma rodada só.
 */

const D = (v: number) => new Prisma.Decimal(v);

const recurrence = (overrides: object) => ({
    type: 'EXPENSE',
    description: 'Conta',
    amount: D(100),
    variable: false,
    dayOfMonth: 10,
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: null,
    active: true,
    account: null,
    category: null,
    ...overrides,
});

function setup() {
    const prisma = {
        recurrence: {
            findMany: jest.fn().mockResolvedValue([
                recurrence({ id: 'aluguel', description: 'Aluguel', amount: D(1500) }),
                recurrence({ id: 'luz', description: 'Luz', variable: true }),
            ]),
        },
        transaction: {
            findMany: jest.fn(({ select }: { select: { referenceMonth?: boolean } }) =>
                Promise.resolve(
                    select.referenceMonth
                        ? // lançamentos dos meses pedidos
                        [{ id: 't1', recurrenceId: 'aluguel', referenceMonth: '2026-12', amount: D(1500), date: new Date('2026-12-05T00:00:00.000Z'), paid: true }]
                        : // histórico da conta variável, do mais recente para o mais antigo
                        [180, 120, 150, 999].map((v) => ({ recurrenceId: 'luz', amount: D(v) })),
                ),
            ),
        },
    };
    const service = new RecurrencesService(prisma as never, {} as never, {} as never);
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