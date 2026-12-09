import { Prisma } from '../generated/prisma/client';
import { CardsService } from './cards.service';

/**
 * D1 do code review: as telas de cartões carregavam o histórico inteiro de lançamentos
 * de todos os cartões a cada requisição (e montavam a lista com custo quadrático).
 * Agora os totais por fatura vêm somados do banco; as compras uma a uma, só da fatura aberta.
 */

const D = (v: number) => new Prisma.Decimal(v);

// Fecha dia 3, vence dia 10
const card = {
    id: 'cartao',
    userId: 'u1',
    name: 'Roxinho',
    type: 'CREDIT_CARD',
    closingDay: 3,
    dueDay: 10,
    creditLimit: D(5000),
    paymentAccount: null,
    paymentAccountId: null,
    color: null,
    archived: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

function setup() {
    const prisma = {
        account: {
            findMany: jest.fn().mockResolvedValue([card]),
            findFirst: jest.fn().mockResolvedValue(card),
        },
        transaction: {
            groupBy: jest.fn(),
            findMany: jest.fn().mockResolvedValue([]),
        },
    };
    // 1ª chamada: compras/estornos por fatura; 2ª: pagamentos por fatura
    prisma.transaction.groupBy
        .mockResolvedValueOnce([
            { accountId: 'cartao', invoiceMonth: '2026-10', type: 'EXPENSE', _sum: { amount: D(1000) }, _count: { _all: 4 } },
            { accountId: 'cartao', invoiceMonth: '2026-10', type: 'INCOME', _sum: { amount: D(100) }, _count: { _all: 1 } },
            { accountId: 'cartao', invoiceMonth: '2026-11', type: 'EXPENSE', _sum: { amount: D(300) }, _count: { _all: 2 } },
        ])
        .mockResolvedValueOnce([
            // fatura de outubro paga com R$ 200 a mais: o crédito passa para novembro
            { destinationAccountId: 'cartao', invoiceMonth: '2026-10', _sum: { amount: D(1100) } },
        ]);
    const service = new CardsService(prisma as never, {} as never);
    return { service, prisma };
}

describe('CardsService com totais somados no banco', () => {
    beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-07T12:00:00.000Z'), doNotFake: ['nextTick', 'setImmediate'] }));
    afterEach(() => jest.useRealTimers());

    it('a listagem não carrega os lançamentos um a um', async () => {
        const { service, prisma } = setup();

        await service.findAll('u1');

        expect(prisma.transaction.groupBy).toHaveBeenCalledTimes(2);
        // a única busca de linhas é a dos lançamentos antigos sem fatura gravada
        expect(prisma.transaction.findMany).toHaveBeenCalledTimes(1);
        expect(prisma.transaction.findMany.mock.calls[0][0].where.invoiceMonth).toBeNull();
    });

    it('limite usado, crédito que passa de fatura e contagem de compras', async () => {
        const { service } = setup();

        const invoices = await service.findInvoices('u1', 'cartao');
        const byMonth = Object.fromEntries(invoices.map((i) => [i.month, i]));

        expect(byMonth['2026-10']).toMatchObject({ total: '900.00', paid: '1100.00', remaining: '0.00', itemsCount: 5, status: 'PAID' });
        expect(byMonth['2026-11']).toMatchObject({ total: '300.00', previousCredit: '200.00', remaining: '100.00', itemsCount: 2, status: 'OVERDUE' });
        // fatura atual (compras de 03/12 em diante caem em janeiro), sem movimento
        expect(byMonth['2027-01']).toMatchObject({ total: '0.00', previousCredit: '0.00', status: 'OPEN' });
    });

    it('lançamento antigo sem fatura gravada continua contando, pela data', async () => {
        const { service, prisma } = setup();
        prisma.transaction.findMany.mockResolvedValue([
            // compra em 05/11, depois do fechamento de novembro (03/11): fatura de dezembro
            { type: 'EXPENSE', amount: D(50), date: new Date('2026-11-05T00:00:00.000Z'), accountId: 'cartao', destinationAccountId: null },
        ]);

        const [result] = await service.findAll('u1');

        expect(result.used).toBe('150.00'); // 900 + 300 + 50 − 1100
        expect(result.pendingInvoices.map((i) => [i.month, i.remaining])).toEqual([
            ['2026-11', '100.00'],
            ['2026-12', '50.00'],
        ]);
    });
});