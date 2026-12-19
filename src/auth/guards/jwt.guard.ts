import { ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ALLOW_API_KEY } from '../../api-keys/allow-api-key.decorator';
import { isApiKey, scopeFor } from '../../api-keys/api-key';
import { ApiKeysService } from '../../api-keys/api-keys.service';

type AuthRequest = Request & { user?: unknown; apiKey?: { id: string; scopes: string[] } };

/**
 * Exige login em toda rota, exceto nas marcadas com @Public(). Registrado como APP_GUARD.
 *
 * O header Authorization: Bearer aceita o access token (JWT) ou uma chave de API (cpk_…).
 * A chave autentica como o dono, mas só nas rotas com @AllowApiKey() e só com o escopo
 * certo: read para GET, write para o resto.
 */
@Injectable()
export class JwtGuard extends AuthGuard('jwt') {
    constructor(
        private reflector: Reflector,
        private apiKeys: ApiKeysService,
    ) {
        super();
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const targets = [context.getHandler(), context.getClass()];
        if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

        const request = context.switchToHttp().getRequest<AuthRequest>();
        const token = request.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
        if (!token || !isApiKey(token)) return super.canActivate(context) as Promise<boolean>;

        if (!this.reflector.getAllAndOverride<boolean>(ALLOW_API_KEY, targets)) {
            throw new ForbiddenException('Esta rota não aceita chave de API. Use o login do app.');
        }
        const auth = await this.apiKeys.authenticate(token);
        if (!auth) throw new UnauthorizedException('Chave de API inválida ou revogada');

        const needed = scopeFor(request.method);
        if (!auth.apiKey.scopes.includes(needed)) {
            throw new ForbiddenException(
                needed === 'write' ? 'Esta chave só pode ler (falta o escopo write).' : 'Esta chave não pode ler (falta o escopo read).',
            );
        }
        request.user = auth.user;
        request.apiKey = auth.apiKey;
        return true;
    }
}