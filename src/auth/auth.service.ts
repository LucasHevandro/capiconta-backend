import {
    BadRequestException,
    ConflictException,
    Injectable,
    Logger,
    UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { AccountType } from '../generated/prisma/client';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { DEFAULT_CATEGORIES } from './default-categories';
import { parseDuration } from '../config/duration';

const USER_PUBLIC_SELECT = {
    id: true,
    name: true,
    email: true,
    avatarUrl: true,
    salaryDay: true,
    onboardedAt: true,
    monthlySummary: true,
    createdAt: true,
} as const;

const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * Hash de uma senha qualquer, só para o login gastar o mesmo tempo com e sem conta:
 * sem ele, e-mail inexistente respondia na hora e senha errada levava o tempo do bcrypt,
 * e pela diferença dava para descobrir quais e-mails têm conta.
 */
let dummyHash: string | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hashSync('capiconta-sem-conta', 12));

/**
 * Tempo em que o refresh token já trocado ainda é recusado sem derrubar a sessão.
 * Cobre duas abas (ou duas requisições) renovando ao mesmo tempo: a segunda perde a
 * corrida, mas não é ataque. Depois disso, reusar o token antigo = token vazado.
 */
const REUSE_GRACE_MS = 60_000;

const INVALID_REFRESH = 'Refresh token inválido ou expirado';

@Injectable()
export class AuthService {
    private readonly googleClient: OAuth2Client;
    private readonly logger = new Logger(AuthService.name);

    constructor(
        private prisma: PrismaService,
        private jwt: JwtService,
        private config: ConfigService,
        private email: EmailService,
    ) {
        this.googleClient = new OAuth2Client(
            this.config.get<string>('GOOGLE_CLIENT_ID'),
        );
    }

    // ─── Cadastro ───────────────────────────────────────────────────────────
    async register(dto: RegisterDto) {
        const email = this.normalizeEmail(dto.email);

        const existing = await this.prisma.user.findUnique({ where: { email } });
        if (existing) {
            throw new ConflictException('E-mail já cadastrado');
        }

        const passwordHash = await bcrypt.hash(dto.password, 12);

        const user = await this.prisma.user.create({
            data: {
                name: dto.name.trim(),
                email,
                passwordHash,
                salaryDay: dto.salaryDay,
                ...this.starterData(),
            },
            select: USER_PUBLIC_SELECT,
        });

        const tokens = await this.generateTokens(user.id, user.email);
        return { user: { ...user, hasPassword: true }, ...tokens };
    }

    // ─── Login ──────────────────────────────────────────────────────────────
    async login(dto: LoginDto) {
        const email = this.normalizeEmail(dto.email);
        const user = await this.prisma.user.findUnique({ where: { email } });

        // Sempre compara uma senha, exista ou não a conta: o tempo de resposta não revela nada
        const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? getDummyHash());

        if (!user) {
            throw new UnauthorizedException('Credenciais inválidas');
        }

        if (!user.passwordHash) {
            throw new UnauthorizedException(
                'Esta conta entra pelo Google. Use o botão do Google ou crie uma senha em "Esqueci minha senha".',
            );
        }

        if (!ok) {
            throw new UnauthorizedException('Credenciais inválidas');
        }

        const tokens = await this.generateTokens(user.id, user.email);
        return { user: this.publicUser(user), ...tokens };
    }

    // ─── Login com Google ───────────────────────────────────────────────────
    async googleLogin(credential: string) {
        const payload = await this.verifyGoogleToken(credential);
        const { sub: googleId, name, picture } = payload;

        if (!payload.email || !payload.email_verified) {
            throw new UnauthorizedException(
                'A conta Google precisa ter um e-mail verificado',
            );
        }
        const email = this.normalizeEmail(payload.email);

        let user = await this.prisma.user.findFirst({
            where: { OR: [{ googleId }, { email }] },
        });

        if (user && !user.googleId) {
            // Já existia cadastro com esse e-mail, feito com senha. O cadastro não confirma
            // o e-mail, então quem criou a senha pode não ser o dono dele; o Google acabou
            // de confirmar que esta pessoa é. A senha antiga deixa de valer e as sessões
            // abertas são encerradas. Para voltar a ter senha: "Esqueci minha senha".
            const [linked] = await this.prisma.$transaction([
                this.prisma.user.update({
                    where: { id: user.id },
                    data: {
                        googleId,
                        passwordHash: null,
                        avatarUrl: user.avatarUrl ?? picture ?? null,
                    },
                }),
                this.prisma.refreshToken.deleteMany({ where: { userId: user.id } }),
                this.prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
            ]);
            user = linked;
        }

        if (!user) {
            user = await this.prisma.user.create({
                data: {
                    name: name ?? email.split('@')[0],
                    email,
                    googleId,
                    avatarUrl: picture ?? null,
                    ...this.starterData(),
                },
            });
        }

        const tokens = await this.generateTokens(user.id, user.email);
        return { user: this.publicUser(user), ...tokens };
    }

    // ─── Refresh ────────────────────────────────────────────────────────────
    /**
     * Troca o refresh token por um par novo, uma única vez.
     * - A troca é atômica: entre duas requisições com o mesmo token, só uma ganha.
     * - O token trocado fica marcado. Se ele voltar depois do intervalo de tolerância,
     *   alguém guardou uma cópia: a sessão inteira (família) é encerrada.
     */
    async refresh(userId: string, refreshToken: string) {
        const now = new Date();
        const stored = await this.prisma.refreshToken.findUnique({
            where: { tokenHash: this.hash(refreshToken) },
        });
        if (!stored || stored.userId !== userId || stored.expiresAt <= now) {
            throw new UnauthorizedException(INVALID_REFRESH);
        }
        if (stored.usedAt) {
            return this.rejectReuse(stored, now);
        }

        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true },
        });
        if (!user) throw new UnauthorizedException(INVALID_REFRESH);

        const tokens = this.signTokens(user.id, user.email);

        await this.prisma.$transaction(async (tx) => {
            // Só marca se ninguém marcou antes: a outra requisição recebe count 0
            const claimed = await tx.refreshToken.updateMany({
                where: { id: stored.id, usedAt: null },
                data: { usedAt: now },
            });
            if (claimed.count === 0) throw new UnauthorizedException(INVALID_REFRESH);

            await tx.refreshToken.create({
                data: {
                    tokenHash: this.hash(tokens.refreshToken),
                    userId: user.id,
                    familyId: stored.familyId,
                    expiresAt: tokens.refreshExpiresAt,
                },
            });

            // Faxina: tokens vencidos do usuário não servem nem para detectar reuso
            await tx.refreshToken.deleteMany({ where: { userId: user.id, expiresAt: { lt: now } } });
        });

        return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    }

    private async rejectReuse(stored: { familyId: string; userId: string; usedAt: Date | null }, now: Date): Promise<never> {
        const usedAgo = now.getTime() - (stored.usedAt?.getTime() ?? 0);
        if (usedAgo < REUSE_GRACE_MS) {
            // Corrida entre abas: a sessão continua com o token novo
            throw new UnauthorizedException(INVALID_REFRESH);
        }

        await this.prisma.refreshToken.deleteMany({ where: { familyId: stored.familyId } });
        this.logger.warn(
            `Refresh token reutilizado ${Math.round(usedAgo / 1000)}s depois da troca: sessão encerrada (usuário ${stored.userId}).`,
        );
        throw new UnauthorizedException('Sessão encerrada por segurança. Entre novamente.');
    }

    // ─── Logout ─────────────────────────────────────────────────────────────
    async logout(userId: string) {
        await this.prisma.refreshToken.deleteMany({ where: { userId } });
        return { message: 'Logout realizado com sucesso' };
    }

    // ─── Me ─────────────────────────────────────────────────────────────────
    async me(userId: string) {
        const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { ...USER_PUBLIC_SELECT, passwordHash: true },
        });
        if (!user) return null;
        // O hash nunca sai: só se a conta tem senha (conta só do Google não tem)
        const { passwordHash, ...rest } = user;
        return { ...rest, hasPassword: passwordHash !== null };
    }

    // ─── Onboarding ─────────────────────────────────────────────────────────
    /** Concluiu ou pulou o onboarding. Repetir não muda a data da primeira vez. */
    async completeOnboarding(userId: string) {
        await this.prisma.user.updateMany({
            where: { id: userId, onboardedAt: null },
            data: { onboardedAt: new Date() },
        });
        return this.me(userId);
    }

    // ─── Esqueci minha senha ────────────────────────────────────────────────
    async forgotPassword(rawEmail: string) {
        // Mesma resposta exista ou não a conta, para não revelar e-mails cadastrados
        const response = {
            message:
                'Se este e-mail estiver cadastrado, você receberá um link para redefinir a senha.',
        };

        const user = await this.prisma.user.findUnique({
            where: { email: this.normalizeEmail(rawEmail) },
        });
        // Conta só com Google também recebe o link: ele vai para o e-mail confirmado
        // pelo Google, então serve para criar uma senha.
        if (!user) return response;

        const token = randomBytes(32).toString('hex');

        await this.prisma.$transaction([
            this.prisma.passwordResetToken.deleteMany({ where: { userId: user.id } }),
            this.prisma.passwordResetToken.create({
                data: {
                    userId: user.id,
                    tokenHash: this.hash(token),
                    expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
                },
            }),
        ]);

        // Sem esperar o envio: com conta, a resposta demorava o tempo do e-mail, e pela diferença
        // dava para descobrir quais e-mails têm conta. Falha de envio já é registrada no log.
        void this.email.sendPasswordReset(user.email, user.name, token);
        return response;
    }

    // ─── Redefinir senha ────────────────────────────────────────────────────
    async resetPassword(token: string, password: string) {
        const resetToken = await this.prisma.passwordResetToken.findUnique({
            where: { tokenHash: this.hash(token) },
        });

        if (
            !resetToken ||
            resetToken.usedAt ||
            resetToken.expiresAt < new Date()
        ) {
            throw new BadRequestException(
                'Link inválido ou expirado. Peça um novo e-mail de redefinição.',
            );
        }

        const passwordHash = await bcrypt.hash(password, 12);

        await this.prisma.$transaction(async (tx) => {
            // Só marca se ninguém usou antes: dois pedidos com o mesmo link não trocam a senha duas vezes
            const claimed = await tx.passwordResetToken.updateMany({
                where: { id: resetToken.id, usedAt: null },
                data: { usedAt: new Date() },
            });
            if (claimed.count === 0) {
                throw new BadRequestException('Link inválido ou expirado. Peça um novo e-mail de redefinição.');
            }
            await tx.user.update({
                where: { id: resetToken.userId },
                data: { passwordHash },
            });
            // Encerra as sessões abertas em todos os aparelhos
            await tx.refreshToken.deleteMany({ where: { userId: resetToken.userId } });
        });

        return { message: 'Senha redefinida com sucesso. Entre com a nova senha.' };
    }

    // ─── Helpers ────────────────────────────────────────────────────────────
    /** Categorias padrão e conta principal criadas junto com o usuário. */
    private starterData() {
        return {
            categories: { create: DEFAULT_CATEGORIES },
            accounts: {
                create: { name: 'Conta principal', type: AccountType.CHECKING },
            },
        };
    }

    private publicUser(user: {
        id: string;
        name: string;
        email: string;
        avatarUrl: string | null;
        salaryDay: number | null;
        onboardedAt: Date | null;
        monthlySummary: boolean;
        passwordHash: string | null;
    }) {
        return {
            id: user.id,
            name: user.name,
            email: user.email,
            avatarUrl: user.avatarUrl,
            salaryDay: user.salaryDay,
            onboardedAt: user.onboardedAt,
            monthlySummary: user.monthlySummary,
            /** Conta só do Google não tem senha: a tela mostra "Criar senha" */
            hasPassword: user.passwordHash !== null,
        };
    }

    private async verifyGoogleToken(credential: string): Promise<TokenPayload> {
        try {
            const ticket = await this.googleClient.verifyIdToken({
                idToken: credential,
                audience: this.config.getOrThrow<string>('GOOGLE_CLIENT_ID'),
            });
            const payload = ticket.getPayload();
            if (!payload) throw new Error('payload vazio');
            return payload;
        } catch {
            throw new UnauthorizedException(
                'Não foi possível validar o login com Google',
            );
        }
    }

    /** Sessão nova (família de refresh token nova), como num login: usada depois de trocar a senha. */
    startSession(userId: string, email: string) {
        return this.generateTokens(userId, email);
    }

    /** Login, cadastro, Google e troca de senha: abre uma sessão nova. */
    private async generateTokens(userId: string, email: string) {
        const tokens = this.signTokens(userId, email);

        await this.prisma.refreshToken.create({
            data: {
                tokenHash: this.hash(tokens.refreshToken),
                userId,
                familyId: randomUUID(),
                expiresAt: tokens.refreshExpiresAt,
            },
        });

        return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
    }

    private signTokens(userId: string, email: string) {
        // jti deixa cada par único: sem ele, dois logins no mesmo segundo geram
        // o mesmo refresh token e o segundo quebra no índice único do hash.
        const payload = { sub: userId, email, jti: randomUUID() };

        const accessExpires = this.config.get<string>('JWT_EXPIRES_IN', '15m');
        const refreshExpires = this.config.get<string>(
            'JWT_REFRESH_EXPIRES_IN',
            '7d',
        );

        const accessToken = this.jwt.sign(payload, {
            secret: this.config.getOrThrow<string>('JWT_SECRET'),
            expiresIn: Math.floor(parseDuration(accessExpires) / 1000),
        });

        const refreshToken = this.jwt.sign(payload, {
            secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
            expiresIn: Math.floor(parseDuration(refreshExpires) / 1000),
        });

        return {
            accessToken,
            refreshToken,
            refreshExpiresAt: new Date(Date.now() + parseDuration(refreshExpires)),
        };
    }

    private normalizeEmail(email: string) {
        return email.trim().toLowerCase();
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