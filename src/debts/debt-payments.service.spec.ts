import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DebtPaymentsService } from './debt-payments.service';

/**
 * R3 do code review: renegociar fecha a antiga, cria o acordo e registra a entrada.
 * Antes eram passos separados; se a entrada falhasse, a renegociação ficava pela metade.
 */

const UPDATED_AT = new Date('2026-12-01T10:00:00.000Z');

const oldDebt = {
    id: 'velha',
    name: 'Cartão Roxo',
    kind: 'CREDIT_CARD',
    creditor: 'Banco Roxo',
    accountId: 'conta-1',
    categoryId: 'cat-dividas',
    status: 'ACTIVE',
    updatedAt: UPDATED_AT,
};

const agreementData = {
    userId: 'u1',
    name: 'Cartão Roxo (acordo)',
    kind: 'CREDIT_CARD',
    currentBalance: 1000,
    accountId: 'conta-1',
    categoryId: 'cat-dividas',
};

function setup() {
    const tx = {
        debt: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            create: jest.fn().mockResolvedValue({ id: 'acordo', name: 'Cartão Roxo (acordo)' }),
        },
        transaction: { create: jest.fn().mockResolvedValue({ id: 'lanc-1' }) },
        debtPayment: { create: jest.fn().mockResolvedValue({ id: 'pag-1' }) },
    };
    const prisma = {
        $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
    };
    const debts = {
        findOwned: jest.fn().mockResolvedValue(oldDebt),
        buildCreateData: jest.fn().mockResolvedValue(agreementData),
        findOne: jest.fn().mockResolvedValue({ id: 'acordo' }),
    };
    const accounts = {
        findUsable: jest.fn().mockResolvedValue({ id: 'conta-1', name: 'Conta principal', archived: false }),
    };

    const service = new DebtPaymentsService(prisma as never, debts as never, accounts as never);
    return { service, prisma, tx, debts, accounts };
}

const renegotiation = (downPayment?: { amount: number; accountId?: string }) =>
    ({
        currentBalance: 1000,
        monthlyRate: 2,
        installmentAmount: 100,
        dueDay: 10,
        ...(downPayment && { downPayment }),
    }) as never;

describe('DebtPaymentsService.renegotiate', () => {
    it('com entrada: fecha a antiga, cria o acordo já abatido e registra a entrada na mesma transação', async () => {
        const { service, prisma, tx } = setup();

        await service.renegotiate('u1', 'velha', renegotiation({ amount: 300 }));

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(tx.debt.updateMany).toHaveBeenCalledWith({
            where: { id: 'velha', updatedAt: UPDATED_AT, status: 'ACTIVE' },
            data: { status: 'RENEGOTIATED' },
        });

        const created = tx.debt.create.mock.calls[0][0].data;
        expect(created.renegotiatedFromId).toBe('velha');
        expect(new Prisma.Decimal(created.currentBalance).toFixed(2)).toBe('700.00');
        expect(created.status).toBeUndefined();

        expect(tx.transaction.create.mock.calls[0][0].data).toMatchObject({
            type: 'EXPENSE',
            description: 'Entrada do acordo · Cartão Roxo (acordo)',
            accountId: 'conta-1',
            categoryId: 'cat-dividas',
        });
        expect(tx.debtPayment.create.mock.calls[0][0].data).toMatchObject({
            debtId: 'acordo',
            transactionId: 'lanc-1',
            kind: 'DOWN_PAYMENT',
        });
    });

    it('sem entrada: só fecha a antiga e cria o acordo', async () => {
        const { service, tx } = setup();

        await service.renegotiate('u1', 'velha', renegotiation());

        expect(tx.debt.create.mock.calls[0][0].data.currentBalance).toBe(1000);
        expect(tx.transaction.create).not.toHaveBeenCalled();
        expect(tx.debtPayment.create).not.toHaveBeenCalled();
    });

    it('entrada que cobre o acordo inteiro já cria o acordo quitado', async () => {
        const { service, tx } = setup();

        await service.renegotiate('u1', 'velha', renegotiation({ amount: 1000 }));

        expect(tx.debt.create.mock.calls[0][0].data.status).toBe('PAID_OFF');
    });

    it('entrada maior que o acordo é recusada antes de gravar qualquer coisa', async () => {
        const { service, prisma } = setup();

        await expect(service.renegotiate('u1', 'velha', renegotiation({ amount: 1500 }))).rejects.toThrow(
            BadRequestException,
        );
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('conta arquivada na entrada é recusada antes de gravar qualquer coisa', async () => {
        const { service, prisma, accounts } = setup();
        accounts.findUsable.mockRejectedValue(new BadRequestException('A conta "Poupança antiga" está arquivada.'));

        await expect(
            service.renegotiate('u1', 'velha', renegotiation({ amount: 300, accountId: 'conta-2' })),
        ).rejects.toThrow('A conta "Poupança antiga" está arquivada.');
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('se a antiga mudou no meio do caminho, nada é criado', async () => {
        const { service, tx } = setup();
        tx.debt.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.renegotiate('u1', 'velha', renegotiation({ amount: 300 }))).rejects.toThrow(
            ConflictException,
        );
        expect(tx.debt.create).not.toHaveBeenCalled();
        expect(tx.transaction.create).not.toHaveBeenCalled();
    });
});