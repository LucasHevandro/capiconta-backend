import { ConflictException } from '@nestjs/common';
import { TransactionsService } from './transactions.service';

/**
 * R5 do code review: o formulário reenvia todos os campos na edição. A fatura só pode
 * ser recalculada quando algo que a define mudou de fato (data, conta, tipo).
 */

const card = { id: 'cartao', name: 'Cartão', type: 'CREDIT_CARD', closingDay: 3, dueDay: 10, archived: false };

// Compra de 02/12 que, por um fechamento antigo, ficou gravada na fatura de janeiro
const current = {
    id: 'compra',
    type: 'EXPENSE',
    amount: { toFixed: () => '100.00' },
    description: 'Mercado',
    date: new Date('2026-12-02T00:00:00.000Z'),
    paid: true,
    notes: null,
    accountId: 'cartao',
    destinationAccountId: null,
    categoryId: 'cat',
    recurrenceId: null,
    referenceMonth: null,
    invoiceMonth: '2027-01',
    installmentGroupId: null,
    installmentNumber: null,
    installmentTotal: null,
    account: { id: 'cartao', name: 'Cartão', type: 'CREDIT_CARD' },
    destinationAccount: null,
    category: { id: 'cat', name: 'Mercado', kind: 'EXPENSE', color: null },
    debtPayment: null,
    goalContribution: null,
    payslipLines: [],
    createdAt: new Date(),
};

function setup() {
    const prisma = {
        transaction: {
            findFirst: jest.fn().mockResolvedValue(current),
            update: jest.fn().mockResolvedValue(current),
            updateMany: jest.fn(),
            delete: jest.fn(),
        },
    };
    const accounts = { findUsable: jest.fn().mockResolvedValue(card) };
    const categories = { findOwned: jest.fn().mockResolvedValue({ id: 'cat', name: 'Mercado', kind: 'EXPENSE', archived: false }) };
    const service = new TransactionsService(prisma as never, accounts as never, categories as never);
    return { service, prisma };
}

// O que o formulário manda ao salvar sem mexer em data, conta ou tipo
const sameForm = {
    type: 'EXPENSE',
    amount: 100,
    description: 'Mercado do mês',
    date: '2026-12-02',
    paid: true,
    accountId: 'cartao',
    destinationAccountId: null,
    categoryId: 'cat',
} as never;

describe('TransactionsService.update e a fatura', () => {
    it('reenviar o formulário com a mesma data e conta não move a compra de fatura', async () => {
        const { service, prisma } = setup();

        await service.update('u1', 'compra', sameForm);

        expect(prisma.transaction.update.mock.calls[0][0].data.invoiceMonth).toBeUndefined();
    });

    it('mudar a data recalcula a fatura', async () => {
        const { service, prisma } = setup();

        await service.update('u1', 'compra', { ...(sameForm as object), date: '2026-12-05' } as never);

        // depois do fechamento (dia 3): fatura de janeiro
        expect(prisma.transaction.update.mock.calls[0][0].data.invoiceMonth).toBe('2027-01');
    });

    it('fatura informada de propósito é respeitada', async () => {
        const { service, prisma } = setup();

        await service.update('u1', 'compra', { ...(sameForm as object), invoiceMonth: '2027-02' } as never);

        expect(prisma.transaction.update.mock.calls[0][0].data.invoiceMonth).toBe('2027-02');
    });
});

describe('lançamentos de outras telas não mudam em Lançamentos', () => {
    // R6 do code review: excluir a transferência de um aporte apagava o aporte em cascata
    const goalTransfer = { ...current, type: 'TRANSFER', goalContribution: { id: 'aporte' } };

    it('aporte de meta não pode ser editado', async () => {
        const { service, prisma } = setup();
        prisma.transaction.findFirst.mockResolvedValue(goalTransfer);

        await expect(service.update('u1', 'compra', sameForm)).rejects.toThrow(ConflictException);
        expect(prisma.transaction.update).not.toHaveBeenCalled();
    });

    it('aporte de meta não pode ser excluído', async () => {
        const { service, prisma } = setup();
        prisma.transaction.findFirst.mockResolvedValue(goalTransfer);

        await expect(service.remove('u1', 'compra')).rejects.toThrow(
            'Este lançamento é um aporte ou retirada de meta. Para desfazer, use o histórico da meta em Metas.',
        );
        expect(prisma.transaction.delete).not.toHaveBeenCalled();
    });

    it('a resposta marca o lançamento como aporte de meta', async () => {
        const { service, prisma } = setup();
        prisma.transaction.findFirst.mockResolvedValue(goalTransfer);

        const result = await service.findOne('u1', 'compra');

        expect(result.isGoalContribution).toBe(true);
    });

    // Salário com holerite: o valor é o líquido das linhas e pode ter pago um consignado
    const salary = {
        ...current,
        type: 'INCOME',
        recurrenceId: 'salario',
        referenceMonth: '2026-12',
        payslipLines: [
            { id: 'l1', kind: 'EARNING', name: 'Salário base', amount: { toNumber: () => 6000, toFixed: () => '6000.00' }, debtPaymentId: null },
            { id: 'l2', kind: 'DEDUCTION', name: 'Consignado', amount: { toNumber: () => 380, toFixed: () => '380.00' }, debtPaymentId: 'p1' },
        ],
    };

    it('salário com holerite não pode ser editado nem excluído aqui', async () => {
        const { service, prisma } = setup();
        prisma.transaction.findFirst.mockResolvedValue(salary);

        await expect(service.update('u1', 'compra', sameForm)).rejects.toThrow('líquido de um holerite');
        await expect(service.remove('u1', 'compra')).rejects.toThrow('líquido de um holerite');
        expect(prisma.transaction.update).not.toHaveBeenCalled();
        expect(prisma.transaction.delete).not.toHaveBeenCalled();
    });

    it('a resposta traz o holerite com os totais', async () => {
        const { service, prisma } = setup();
        prisma.transaction.findFirst.mockResolvedValue(salary);

        const result = await service.findOne('u1', 'compra');

        expect(result.payslip).toMatchObject({ gross: '6000.00', deductions: '380.00', net: '5620.00' });
        expect(result.payslip?.lines[1]).toMatchObject({ name: 'Consignado', paysDebt: true });
    });
});