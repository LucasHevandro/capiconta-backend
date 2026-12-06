import { UnauthorizedException } from '@nestjs/common';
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
        passwordResetToken: { create: jest.fn(), deleteMany: jest.fn() },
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