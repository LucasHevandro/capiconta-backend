import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

/**
 * A1 do code review: o cadastro com senha não confirma o e-mail. Quando o dono
 * de verdade entra pelo Google, a senha criada por outra pessoa não pode continuar valendo.
 */

const GOOGLE_ID = 'google-123';
const EMAIL = 'fulano@gmail.com';

function setup() {
    const prisma = {
        user: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
        refreshToken: { create: jest.fn(), deleteMany: jest.fn() },
        passwordResetToken: { create: jest.fn(), deleteMany: jest.fn(), findUnique: jest.fn() },
        // Forma em lista: as operações já foram chamadas, só esperamos todas
        $transaction: jest.fn((operations: unknown[]) => Promise.all(operations)),
    };
    const jwt = { sign: jest.fn(() => 'token') };
    const config = {
        get: jest.fn((_key: string, fallback?: unknown) => fallback),
        getOrThrow: jest.fn(() => 'segredo'),
    };
    const email = { sendPasswordReset: jest.fn().mockResolvedValue(true) };

    const service = new AuthService(prisma as never, jwt as never, config as never, email as never);
    const verifyIdToken = jest.fn().mockResolvedValue({
        getPayload: () => ({ sub: GOOGLE_ID, email: EMAIL, email_verified: true, name: 'Fulano', picture: 'foto.png' }),
    });
    Object.assign(service, { googleClient: { verifyIdToken } });

    return { service, prisma, email };
}

const passwordUser = {
    id: 'u1',
    name: 'Fulano',
    email: EMAIL,
    passwordHash: 'hash-da-senha',
    googleId: null,
    avatarUrl: null,
    salaryDay: null,
    onboardedAt: null,
};

describe('AuthService.googleLogin', () => {
    it('ao vincular o Google a uma conta com senha, apaga a senha e encerra as sessões', async () => {
        const { service, prisma } = setup();
        prisma.user.findFirst.mockResolvedValue(passwordUser);
        prisma.user.update.mockResolvedValue({ ...passwordUser, googleId: GOOGLE_ID, passwordHash: null });

        const result = await service.googleLogin('credencial');

        expect(prisma.user.update).toHaveBeenCalledWith({
            where: { id: 'u1' },
            data: { googleId: GOOGLE_ID, passwordHash: null, avatarUrl: 'foto.png' },
        });
        expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
        expect(prisma.passwordResetToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(result.user.id).toBe('u1');
        // a sessão nova é criada depois de encerrar as antigas
        expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
    });

    it('conta já ligada ao Google não perde a senha nem as sessões', async () => {
        const { service, prisma } = setup();
        prisma.user.findFirst.mockResolvedValue({ ...passwordUser, googleId: GOOGLE_ID });

        await service.googleLogin('credencial');

        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
    });

    it('e-mail novo cria a conta sem senha', async () => {
        const { service, prisma } = setup();
        prisma.user.findFirst.mockResolvedValue(null);
        prisma.user.create.mockResolvedValue({ ...passwordUser, id: 'u2', passwordHash: null, googleId: GOOGLE_ID });

        const result = await service.googleLogin('credencial');

        expect(prisma.user.create).toHaveBeenCalledTimes(1);
        expect(prisma.user.create.mock.calls[0][0].data).not.toHaveProperty('passwordHash');
        expect(result.user.id).toBe('u2');
    });
});

describe('conta que só entra pelo Google', () => {
    const googleOnly = { ...passwordUser, passwordHash: null, googleId: GOOGLE_ID };

    it('recebe o link de "Esqueci minha senha" para criar uma senha', async () => {
        const { service, prisma, email } = setup();
        prisma.user.findUnique.mockResolvedValue(googleOnly);

        await service.forgotPassword(EMAIL);

        expect(prisma.passwordResetToken.create).toHaveBeenCalledTimes(1);
        expect(email.sendPasswordReset).toHaveBeenCalledWith(EMAIL, 'Fulano', expect.any(String));
    });

    it('o login com senha explica como criar uma', async () => {
        const { service, prisma } = setup();
        prisma.user.findUnique.mockResolvedValue(googleOnly);

        await expect(service.login({ email: EMAIL, password: 'qualquer1' })).rejects.toThrow(
            new UnauthorizedException(
                'Esta conta entra pelo Google. Use o botão do Google ou crie uma senha em "Esqueci minha senha".',
            ),
        );
    });
});


/**
 * A2 do code review: a renovação apagava o token antigo sem conferir se outra requisição
 * já tinha usado o mesmo token (as duas ganhavam sessão), e um token vazado reusado
 * depois da troca só levava 401, sem encerrar a sessão de quem o roubou.
 */
describe('AuthService.refresh', () => {
    const NOW = new Date('2026-12-07T12:00:00.000Z');
    const stored = (overrides: object = {}) => ({
        id: 'rt-1',
        userId: 'u1',
        familyId: 'familia-1',
        usedAt: null,
        expiresAt: new Date('2026-12-14T12:00:00.000Z'),
        ...overrides,
    });

    function setupRefresh(token = stored()) {
        const tx = {
            refreshToken: {
                updateMany: jest.fn().mockResolvedValue({ count: 1 }),
                create: jest.fn(),
                deleteMany: jest.fn(),
            },
        };
        const prisma = {
            user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', email: EMAIL }) },
            refreshToken: { findUnique: jest.fn().mockResolvedValue(token), deleteMany: jest.fn(), create: jest.fn() },
            $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
        };
        const jwt = { sign: jest.fn(() => 'token-novo') };
        const config = {
            get: jest.fn((_key: string, fallback?: unknown) => fallback),
            getOrThrow: jest.fn(() => 'segredo'),
        };
        const service = new AuthService(prisma as never, jwt as never, config as never, {} as never);
        return { service, prisma, tx };
    }

    beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] }));
    afterEach(() => jest.useRealTimers());

    it('troca o token uma vez só e mantém a nova na mesma sessão', async () => {
        const { service, tx } = setupRefresh();

        const result = await service.refresh('u1', 'token-antigo');

        expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
            where: { id: 'rt-1', usedAt: null },
            data: { usedAt: NOW },
        });
        expect(tx.refreshToken.create.mock.calls[0][0].data).toMatchObject({ userId: 'u1', familyId: 'familia-1' });
        expect(result).toEqual({ accessToken: 'token-novo', refreshToken: 'token-novo' });
    });

    it('duas requisições com o mesmo token: a que perde a corrida não ganha sessão', async () => {
        const { service, tx } = setupRefresh();
        tx.refreshToken.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.refresh('u1', 'token-antigo')).rejects.toThrow(UnauthorizedException);
        expect(tx.refreshToken.create).not.toHaveBeenCalled();
    });

    it('token trocado há pouco (outra aba): recusa, mas não derruba a sessão', async () => {
        const { service, prisma, tx } = setupRefresh(stored({ usedAt: new Date(NOW.getTime() - 10_000) }));

        await expect(service.refresh('u1', 'token-antigo')).rejects.toThrow('Refresh token inválido ou expirado');
        expect(prisma.refreshToken.deleteMany).not.toHaveBeenCalled();
        expect(tx.refreshToken.create).not.toHaveBeenCalled();
    });

    it('token trocado há muito tempo voltou: encerra a sessão inteira', async () => {
        const { service, prisma, tx } = setupRefresh(stored({ usedAt: new Date(NOW.getTime() - 5 * 60_000) }));

        await expect(service.refresh('u1', 'token-antigo')).rejects.toThrow(
            'Sessão encerrada por segurança. Entre novamente.',
        );
        expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { familyId: 'familia-1' } });
        expect(tx.refreshToken.create).not.toHaveBeenCalled();
    });

    it.each([
        ['não existe (logout ou sessão encerrada)', null],
        ['é de outro usuário', stored({ userId: 'u2' })],
        ['venceu', stored({ expiresAt: new Date(NOW.getTime() - 1) })],
    ])('recusa token que %s', async (_case, token) => {
        const { service, tx } = setupRefresh(token as never);

        await expect(service.refresh('u1', 'token-antigo')).rejects.toThrow('Refresh token inválido ou expirado');
        expect(tx.refreshToken.updateMany).not.toHaveBeenCalled();
    });
});

describe('sessão nova', () => {
    it('cada login abre uma família própria de tokens', async () => {
        const { service, prisma } = setup();
        prisma.user.findFirst.mockResolvedValue({ ...passwordUser, googleId: GOOGLE_ID });

        await service.googleLogin('credencial');
        await service.googleLogin('credencial');

        const [first, second] = prisma.refreshToken.create.mock.calls.map((call) => call[0].data.familyId);
        expect(typeof first).toBe('string');
        expect(first).not.toBe(second);
    });
});

/** Dois pedidos com o mesmo link de redefinição: só o primeiro troca a senha. */
describe('AuthService.resetPassword', () => {
    it('recusa o link que outro pedido acabou de usar, sem trocar a senha', async () => {
        const { service, prisma } = setup();
        prisma.passwordResetToken.findUnique.mockResolvedValue({
            id: 'reset-1',
            userId: 'u1',
            usedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
        });
        const tx = {
            passwordResetToken: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
            user: { update: jest.fn() },
            refreshToken: { deleteMany: jest.fn() },
        };
        prisma.$transaction.mockImplementation(((callback: (t: typeof tx) => Promise<unknown>) => callback(tx)) as never);

        await expect(service.resetPassword('token-do-email', 'NovaSenha123')).rejects.toThrow(BadRequestException);
        expect(tx.user.update).not.toHaveBeenCalled();
        expect(tx.refreshToken.deleteMany).not.toHaveBeenCalled();
    });
});
