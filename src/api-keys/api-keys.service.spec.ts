import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { hashApiKey } from './api-key';

function setup() {
    const prisma = {
        apiKey: {
            count: jest.fn().mockResolvedValue(0),
            create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'k1', ...data, hash: undefined })),
            findMany: jest.fn().mockResolvedValue([]),
            findUnique: jest.fn(),
            update: jest.fn().mockResolvedValue({}),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
    };
    return { service: new ApiKeysService(prisma as never), prisma };
}

describe('ApiKeysService', () => {
    it('cria: devolve a chave uma vez e guarda só o hash e o começo', async () => {
        const { service, prisma } = setup();
        const result = await service.create('u1', { name: 'Muse', scopes: ['write', 'read'] });

        const data = prisma.apiKey.create.mock.calls[0][0].data;
        expect(result.key).toMatch(/^cpk_/);
        expect(data).toEqual({
            userId: 'u1',
            name: 'Muse',
            prefix: result.key.slice(0, 12),
            hash: hashApiKey(result.key),
            scopes: ['read', 'write'],
        });
        expect(JSON.stringify(data)).not.toContain(result.key);
    });

    it('limite de chaves ativas', async () => {
        const { service, prisma } = setup();
        prisma.apiKey.count.mockResolvedValue(10);
        await expect(service.create('u1', { name: 'X', scopes: ['read'] })).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.apiKey.create).not.toHaveBeenCalled();
    });

    it('revoga só a chave da pessoa; de outra pessoa é 404', async () => {
        const { service, prisma } = setup();
        await service.revoke('u1', 'k1');
        expect(prisma.apiKey.updateMany).toHaveBeenCalledWith({
            where: { id: 'k1', userId: 'u1', revokedAt: null },
            data: { revokedAt: expect.any(Date) },
        });

        prisma.apiKey.updateMany.mockResolvedValue({ count: 0 });
        prisma.apiKey.count.mockResolvedValue(0);
        await expect(service.revoke('u2', 'k1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('autentica pelo hash; revogada não entra', async () => {
        const { service, prisma } = setup();
        const user = { id: 'u1', name: 'Lucas', email: 'l@x.com', avatarUrl: null };
        prisma.apiKey.findUnique.mockResolvedValue({ id: 'k1', scopes: ['read'], revokedAt: null, lastUsedAt: null, user });

        expect(await service.authenticate('cpk_abc')).toEqual({ user, apiKey: { id: 'k1', scopes: ['read'] } });
        expect(prisma.apiKey.findUnique.mock.calls[0][0].where).toEqual({ hash: hashApiKey('cpk_abc') });
        expect(prisma.apiKey.update).toHaveBeenCalledTimes(1);

        prisma.apiKey.findUnique.mockResolvedValue({ id: 'k1', scopes: ['read'], revokedAt: new Date(), lastUsedAt: null, user });
        expect(await service.authenticate('cpk_abc')).toBeNull();
    });

    it('último uso grava no máximo uma vez por minuto', async () => {
        const { service, prisma } = setup();
        const user = { id: 'u1', name: 'Lucas', email: 'l@x.com', avatarUrl: null };
        prisma.apiKey.findUnique.mockResolvedValue({ id: 'k1', scopes: ['read'], revokedAt: null, lastUsedAt: new Date(), user });
        await service.authenticate('cpk_abc');
        expect(prisma.apiKey.update).not.toHaveBeenCalled();
    });
});