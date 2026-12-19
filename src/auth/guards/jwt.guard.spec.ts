import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtGuard } from './jwt.guard';
import { IS_PUBLIC_KEY, Public } from '../decorators/public.decorator';
import { AllowApiKey } from '../../api-keys/allow-api-key.decorator';
import { generateApiKey } from '../../api-keys/api-key';

/**
 * X3 do code review: cada controller precisava lembrar do @UseGuards(JwtGuard).
 * Agora o guard é global e só as rotas com @Public() ficam abertas.
 */

class OpenController {
    @Public()
    login() { }
}

@Public()
class OpenClass {
    check() { }
}

class ClosedController {
    list() { }
}

@AllowApiKey()
class KeyController {
    list() { }
}

const contextFor = (controller: new () => object, handler: string, request: object = { headers: {} }) =>
    ({
        getHandler: () => (controller.prototype as Record<string, unknown>)[handler],
        getClass: () => controller,
        switchToHttp: () => ({ getRequest: () => request }),
    }) as never;

describe('JwtGuard global', () => {
    const passport = jest.spyOn(AuthGuard('jwt').prototype, 'canActivate').mockReturnValue(false);
    const apiKeys = { authenticate: jest.fn() };
    const guard = new JwtGuard(new Reflector(), apiKeys as never);
    const { key } = generateApiKey();
    const USER = { id: 'u1', name: 'Lucas', email: 'l@x.com', avatarUrl: null };
    const withKey = (method: string) => ({ method, headers: { authorization: `Bearer ${key}` } }) as Record<string, unknown>;

    beforeEach(() => {
        passport.mockClear();
        apiKeys.authenticate.mockReset();
    });

    it('@Public() no método libera sem token', async () => {
        expect(await guard.canActivate(contextFor(OpenController, 'login'))).toBe(true);
        expect(passport).not.toHaveBeenCalled();
    });

    it('@Public() no controller libera todas as rotas dele', async () => {
        expect(await guard.canActivate(contextFor(OpenClass, 'check'))).toBe(true);
        expect(passport).not.toHaveBeenCalled();
    });

    it('sem @Public(), confere o token', async () => {
        expect(await guard.canActivate(contextFor(ClosedController, 'list'))).toBe(false);
        expect(passport).toHaveBeenCalledTimes(1);
    });

    it('JWT continua indo para o passport, mesmo nas rotas que aceitam chave', async () => {
        const request = { method: 'GET', headers: { authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' } };
        await guard.canActivate(contextFor(KeyController, 'list', request));
        expect(passport).toHaveBeenCalledTimes(1);
        expect(apiKeys.authenticate).not.toHaveBeenCalled();
    });

    it('chave com o escopo certo entra como o dono', async () => {
        apiKeys.authenticate.mockResolvedValue({ user: USER, apiKey: { id: 'k1', scopes: ['read', 'write'] } });
        const request = withKey('POST');
        expect(await guard.canActivate(contextFor(KeyController, 'list', request))).toBe(true);
        expect(request.user).toEqual(USER);
        expect(request.apiKey).toEqual({ id: 'k1', scopes: ['read', 'write'] });
        expect(apiKeys.authenticate).toHaveBeenCalledWith(key);
        expect(passport).not.toHaveBeenCalled();
    });

    it('chave só de leitura não altera; só de escrita não lê', async () => {
        apiKeys.authenticate.mockResolvedValue({ user: USER, apiKey: { id: 'k1', scopes: ['read'] } });
        await expect(guard.canActivate(contextFor(KeyController, 'list', withKey('DELETE')))).rejects.toThrow('falta o escopo write');
        expect(await guard.canActivate(contextFor(KeyController, 'list', withKey('GET')))).toBe(true);

        apiKeys.authenticate.mockResolvedValue({ user: USER, apiKey: { id: 'k1', scopes: ['write'] } });
        await expect(guard.canActivate(contextFor(KeyController, 'list', withKey('GET')))).rejects.toThrow('falta o escopo read');
    });

    it('chave revogada ou desconhecida: 401', async () => {
        apiKeys.authenticate.mockResolvedValue(null);
        await expect(guard.canActivate(contextFor(KeyController, 'list', withKey('GET')))).rejects.toBeInstanceOf(
            UnauthorizedException,
        );
    });

    it('rota sem @AllowApiKey() (perfil, senha, chaves) recusa a chave sem nem consultar', async () => {
        await expect(guard.canActivate(contextFor(ClosedController, 'list', withKey('GET')))).rejects.toBeInstanceOf(
            ForbiddenException,
        );
        expect(apiKeys.authenticate).not.toHaveBeenCalled();
        expect(passport).not.toHaveBeenCalled();
    });

    it('a marca é a que o guard procura', () => {
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, OpenClass)).toBe(true);
    });
});