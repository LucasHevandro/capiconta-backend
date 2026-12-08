import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { JwtGuard } from './jwt.guard';
import { IS_PUBLIC_KEY, Public } from '../decorators/public.decorator';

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

const contextFor = (controller: new () => object, handler: string) =>
    ({
        getHandler: () => (controller.prototype as Record<string, unknown>)[handler],
        getClass: () => controller,
    }) as never;

describe('JwtGuard global', () => {
    const passport = jest.spyOn(AuthGuard('jwt').prototype, 'canActivate').mockReturnValue(false);
    const guard = new JwtGuard(new Reflector());

    beforeEach(() => passport.mockClear());

    it('@Public() no método libera sem token', () => {
        expect(guard.canActivate(contextFor(OpenController, 'login'))).toBe(true);
        expect(passport).not.toHaveBeenCalled();
    });

    it('@Public() no controller libera todas as rotas dele', () => {
        expect(guard.canActivate(contextFor(OpenClass, 'check'))).toBe(true);
        expect(passport).not.toHaveBeenCalled();
    });

    it('sem @Public(), confere o token', () => {
        expect(guard.canActivate(contextFor(ClosedController, 'list'))).toBe(false);
        expect(passport).toHaveBeenCalledTimes(1);
    });

    it('a marca é a que o guard procura', () => {
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, OpenClass)).toBe(true);
    });
});