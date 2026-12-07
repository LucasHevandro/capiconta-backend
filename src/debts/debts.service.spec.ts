import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DebtsService } from './debts.service';

/**
 * R7 do code review: com pagamentos registrados, mudar o saldo direto quebrava o histórico
 * (o estorno devolvia o saldo de antes do pagamento e apagava a correção). Agora a
 * diferença vira um ajuste no histórico, que também pode ser estornado.
 */

const UPDATED_AT = new Date('2026-12-01T10:00:00.000Z');
const D = (v: number) => new Prisma.Decimal(v);

const payment = { id: 'pag-1', kind: 'REGULAR', paidAt: new Date('2026-11-10T00:00:00.000Z') };

const debt = (overrides: object = {}) => ({
    id: 'divida',
    status: 'ACTIVE',
    currentBalance: D(5000),
    updatedAt: UPDATED_AT,
    payments: [payment],
    installments: [],
    ...overrides,
});

function setup(current = debt()) {
    const tx = {
        debt: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        debtPayment: { create: jest.fn() },
    };
    const prisma = {
        debt: { findFirst: jest.fn().mockResolvedValue(current), update: jest.fn() },
        $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
    };
    const service = new DebtsService(prisma as never, {} as never, {} as never);
    // findOne monta a resposta completa; aqui só interessa o que foi gravado
    jest.spyOn(service, 'findOne').mockResolvedValue({} as never);
    return { service, prisma, tx };
}

describe('DebtsService.update e o saldo', () => {
    it('sem pagamentos, o saldo é corrigido direto, sem ajuste', async () => {
        const { service, prisma, tx } = setup(debt({ payments: [] }));

        await service.update('u1', 'divida', { currentBalance: 4800 } as never);

        expect(prisma.debt.update.mock.calls[0][0].data.currentBalance.toFixed(2)).toBe('4800.00');
        expect(tx.debtPayment.create).not.toHaveBeenCalled();
    });

    it('com pagamentos e o mesmo saldo (formulário reenviado), não cria ajuste', async () => {
        const { service, prisma, tx } = setup();

        await service.update('u1', 'divida', { name: 'Empréstimo', currentBalance: 5000 } as never);

        expect(prisma.debt.update).toHaveBeenCalledTimes(1);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(tx.debtPayment.create).not.toHaveBeenCalled();
    });

    it('com pagamentos, saldo menor vira ajuste no histórico, junto com as outras mudanças', async () => {
        const { service, prisma, tx } = setup();

        await service.update('u1', 'divida', { name: 'Empréstimo', currentBalance: 4700 } as never);

        expect(prisma.debt.update).not.toHaveBeenCalled();
        const lock = tx.debt.updateMany.mock.calls[0][0];
        expect(lock.where).toEqual({ id: 'divida', updatedAt: UPDATED_AT });
        expect(lock.data.name).toBe('Empréstimo');
        expect(lock.data.currentBalance.toFixed(2)).toBe('4700.00');
        expect(lock.data.status).toBeUndefined();

        const adjustment = tx.debtPayment.create.mock.calls[0][0].data;
        expect(adjustment.kind).toBe('ADJUSTMENT');
        expect(adjustment.transactionId).toBeUndefined();
        expect(adjustment.amount.toFixed(2)).toBe('0.00');
        expect(adjustment.principal.toFixed(2)).toBe('300.00');
        expect(adjustment.balanceAfter.toFixed(2)).toBe('4700.00');
    });

    it('saldo maior (juros do extrato) fica como ajuste negativo', async () => {
        const { service, tx } = setup();

        await service.update('u1', 'divida', { currentBalance: 5250.4 } as never);

        expect(tx.debtPayment.create.mock.calls[0][0].data.principal.toFixed(2)).toBe('-250.40');
    });

    it('ajuste para zero quita a dívida', async () => {
        const { service, tx } = setup();

        await service.update('u1', 'divida', { currentBalance: 0 } as never);

        expect(tx.debt.updateMany.mock.calls[0][0].data.status).toBe('PAID_OFF');
    });

    it('se a dívida mudou no meio do caminho (outra aba, pagamento), o ajuste não é gravado', async () => {
        const { service, tx } = setup();
        tx.debt.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.update('u1', 'divida', { currentBalance: 4700 } as never)).rejects.toThrow(
            ConflictException,
        );
        expect(tx.debtPayment.create).not.toHaveBeenCalled();
    });

    it('dívida quitada não tem o saldo ajustado', async () => {
        const { service, prisma } = setup(debt({ status: 'PAID_OFF', currentBalance: D(0) }));

        await expect(service.update('u1', 'divida', { currentBalance: 100 } as never)).rejects.toThrow(
            BadRequestException,
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});