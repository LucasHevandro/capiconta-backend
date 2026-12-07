import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AccountsService } from './accounts.service';

/**
 * X2 do code review: a regra "conta arquivada só vale se já era a escolhida" estava
 * repetida em vários services. Agora é o AccountsService.findUsable.
 */

const account = (overrides: object = {}) => ({
    id: 'conta',
    name: 'Poupança',
    type: 'CHECKING',
    archived: false,
    ...overrides,
});

function setup(found: object | null) {
    const prisma = { account: { findFirst: jest.fn().mockResolvedValue(found) } };
    return new AccountsService(prisma as never);
}

describe('AccountsService.findUsable', () => {
    it('devolve a conta ativa do usuário', async () => {
        await expect(setup(account()).findUsable('u1', 'conta')).resolves.toMatchObject({ id: 'conta' });
    });

    it('conta de outro usuário (ou inexistente) dá 404', async () => {
        await expect(setup(null).findUsable('u1', 'conta')).rejects.toThrow(NotFoundException);
    });

    it('recusa conta arquivada escolhida agora', async () => {
        await expect(setup(account({ archived: true })).findUsable('u1', 'conta')).rejects.toThrow(
            'A conta "Poupança" está arquivada.',
        );
    });

    it('aceita conta arquivada que já era a escolhida (edição)', async () => {
        await expect(
            setup(account({ archived: true })).findUsable('u1', 'conta', { previous: 'conta' }),
        ).resolves.toMatchObject({ id: 'conta' });
    });

    it('com cardMessage, recusa cartão com a mensagem de quem chamou', async () => {
        const service = setup(account({ type: 'CREDIT_CARD' }));

        await expect(service.findUsable('u1', 'conta', { cardMessage: 'Use uma conta, não um cartão.' })).rejects.toThrow(
            new BadRequestException('Use uma conta, não um cartão.'),
        );
        // sem cardMessage, cartão é aceito (compra no cartão, por exemplo)
        await expect(service.findUsable('u1', 'conta')).resolves.toMatchObject({ type: 'CREDIT_CARD' });
    });
});