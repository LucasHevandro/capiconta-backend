import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class JwtRefreshStrategy extends PassportStrategy(
    Strategy,
    'jwt-refresh',
) {
    constructor(
        private prisma: PrismaService,
        configService: ConfigService,
    ) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
            passReqToCallback: true,
        });
    }

    async validate(req: Request, payload: { sub: string }) {
        const refreshToken =
            req.headers.authorization?.replace('Bearer ', '') ?? '';
        const tokenHash = createHash('sha256').update(refreshToken).digest('hex');

        const stored = await this.prisma.refreshToken.findUnique({
            where: { tokenHash },
        });

        if (
            !stored ||
            stored.userId !== payload.sub ||
            stored.expiresAt < new Date()
        ) {
            throw new UnauthorizedException('Refresh token inválido ou expirado');
        }

        return { id: payload.sub, refreshToken };
    }
}