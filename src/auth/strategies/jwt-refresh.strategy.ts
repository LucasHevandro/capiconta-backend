import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

/**
 * Só confere a assinatura e a validade do JWT. O resto (token já trocado, reuso,
 * sessão encerrada) é decidido no AuthService.refresh, numa operação atômica.
 */
@Injectable()
export class JwtRefreshStrategy extends PassportStrategy(
    Strategy,
    'jwt-refresh',
) {
    constructor(configService: ConfigService) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
            passReqToCallback: true,
        });
    }

    validate(req: Request, payload: { sub: string }) {
        const refreshToken =
            req.headers.authorization?.replace('Bearer ', '') ?? '';
        return { id: payload.sub, refreshToken };
    }
}