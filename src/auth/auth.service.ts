import {
    ConflictException,
    Injectable,
    UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AccountType } from '../generated/prisma/client';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { DEFAULT_CATEGORIES } from './default-categories';

const USER_PUBLIC_SELECT = {
    id: true,
    name: true,
    email: true,
    avatarUrl: true,
    salaryDay: true,
    createdAt: true,
} as const;

@Injectable()
export class AuthService {
    constructor(
        private prisma: PrismaService,
        private jwt: JwtService,
        private config: ConfigService,
    ) { }

    // ─── Cadastro ───────────────────────────────────────────────────────────
    async register(dto: RegisterDto) {
        const email = dto.email.trim().toLowerCase();

        const existing = await this.prisma.user.findUnique({ where: { email } });
        if (existing) {
            throw new ConflictException('E-mail já cadastrado');
        }

        const passwordHash = await bcrypt.hash(dto.password, 12);

        // Criação aninhada: usuário, categorias padrão e conta principal
        // são gravados numa única operação (tudo ou nada).
        const user = await this.prisma.user.create({
            data: {
                name: dto.name.trim(),
                email,
                passwordHash,
                salaryDay: dto.salaryDay,
                categories: { create: DEFAULT_CATEGORIES },
                accounts: {
                    create: { name: 'Conta principal', type: AccountType.CHECKING },
                },
            },
            select: USER_PUBLIC_SELECT,
        });

        const tokens = await this.generateTokens(user.id, user.email);
        return { user, ...tokens };
    }

    // ─── Login ──────────────────────────────────────────────────────────────
    async login(dto: LoginDto) {
        const email = dto.email.trim().toLowerCase();
        const user = await this.prisma.user.findUnique({ where: { email } });

        if (!user) {
            throw new UnauthorizedException('Credenciais inválidas');
        }

        if (!user.passwordHash) {
            throw new UnauthorizedException(
                'Esta conta usa login com Google. Entre pelo botão do Google.',
            );
        }

        const ok = await bcrypt.compare(dto.password, user.passwordHash);
        if (!ok) {
            throw new UnauthorizedException('Credenciais inválidas');
        }

        const tokens = await this.generateTokens(user.id, user.email);
        return {
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                avatarUrl: user.avatarUrl,
                salaryDay: user.salaryDay,
            },
            ...tokens,
        };
    }

    // ─── Refresh ────────────────────────────────────────────────────────────
    async refresh(userId: string, oldRefreshToken: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true },
        });
        if (!user) throw new UnauthorizedException();

        // deleteMany não lança erro se o token já tiver sido removido
        await this.prisma.refreshToken.deleteMany({
            where: { tokenHash: this.hash(oldRefreshToken) },
        });

        return this.generateTokens(user.id, user.email);
    }

    // ─── Logout ─────────────────────────────────────────────────────────────
    async logout(userId: string) {
        await this.prisma.refreshToken.deleteMany({ where: { userId } });
        return { message: 'Logout realizado com sucesso' };
    }

    // ─── Me ─────────────────────────────────────────────────────────────────
    async me(userId: string) {
        return this.prisma.user.findUnique({
            where: { id: userId },
            select: USER_PUBLIC_SELECT,
        });
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    private async generateTokens(userId: string, email: string) {
        const payload = { sub: userId, email };

        const accessExpires = this.config.get<string>('JWT_EXPIRES_IN', '15m');
        const refreshExpires = this.config.get<string>(
            'JWT_REFRESH_EXPIRES_IN',
            '7d',
        );

        const accessToken = this.jwt.sign(payload, {
            secret: this.config.getOrThrow<string>('JWT_SECRET'),
            expiresIn: this.toSeconds(accessExpires),
        });

        const refreshToken = this.jwt.sign(payload, {
            secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
            expiresIn: this.toSeconds(refreshExpires),
        });

        await this.prisma.refreshToken.create({
            data: {
                tokenHash: this.hash(refreshToken),
                userId,
                expiresAt: new Date(Date.now() + this.toMs(refreshExpires)),
            },
        });

        return { accessToken, refreshToken };
    }

    private hash(value: string) {
        return createHash('sha256').update(value).digest('hex');
    }

    private toMs(value: string) {
        const match = value.match(/^(\d+)([smhd])$/);
        if (!match) return 7 * 24 * 60 * 60 * 1000;

        const units: Record<string, number> = {
            s: 1_000,
            m: 60_000,
            h: 3_600_000,
            d: 86_400_000,
        };
        return Number(match[1]) * units[match[2]];
    }

    private toSeconds(value: string) {
        return Math.floor(this.toMs(value) / 1000);
    }
}