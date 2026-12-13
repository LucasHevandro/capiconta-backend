import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { AuthService } from './auth.service';
import { ChangeEmailDto, ChangePasswordDto, ConfirmIdentityDto, UpdateProfileDto } from './dto/profile.dto';
import { cleanForExport, EXPORT_VERSION } from './data-export';

/** O link de troca de e-mail vale por 1 hora */
const EMAIL_TOKEN_TTL_MS = 60 * 60 * 1000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * Dados da própria conta: nome e dia do salário, senha, e-mail (com confirmação por link),
 * sessões abertas e exclusão. As operações sensíveis pedem a senha atual; conta só do
 * Google, que não tem senha, confirma digitando o e-mail.
 */
@Injectable()
export class ProfileService {
    constructor(
        private prisma: PrismaService,
        private auth: AuthService,
        private email: EmailService,
    ) { }

    async update(userId: string, dto: UpdateProfileDto) {
        await this.prisma.user.update({
            where: { id: userId },
            data: { name: dto.name?.trim(), salaryDay: dto.salaryDay, monthlySummary: dto.monthlySummary },
        });
        return this.auth.me(userId);
    }

    /**
     * Troca (ou cria, em conta só do Google) a senha. As outras sessões são encerradas e
     * este aparelho recebe um par de tokens novo, para continuar logado.
     */
    async changePassword(userId: string, dto: ChangePasswordDto) {
        const user = await this.findUser(userId);
        if (user.passwordHash) {
            if (!dto.currentPassword || !(await bcrypt.compare(dto.currentPassword, user.passwordHash))) {
                throw new ForbiddenException('A senha atual não confere.');
            }
            if (await bcrypt.compare(dto.newPassword, user.passwordHash)) {
                throw new BadRequestException('A nova senha precisa ser diferente da atual.');
            }
        }

        const passwordHash = await bcrypt.hash(dto.newPassword, 12);
        await this.prisma.$transaction([
            this.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
            this.prisma.refreshToken.deleteMany({ where: { userId } }),
            this.prisma.passwordResetToken.deleteMany({ where: { userId } }),
        ]);
        return this.auth.startSession(user.id, user.email);
    }

    /** Pede a troca: o e-mail só muda quando a pessoa abrir o link enviado para o endereço novo. */
    async requestEmailChange(userId: string, dto: ChangeEmailDto) {
        const user = await this.findUser(userId);
        await this.confirmIdentity(user, dto);

        const newEmail = normalizeEmail(dto.newEmail);
        if (newEmail === user.email) throw new BadRequestException('Esse já é o seu e-mail.');
        const taken = await this.prisma.user.findUnique({ where: { email: newEmail }, select: { id: true } });
        if (taken) throw new ConflictException('Este e-mail já está em uso em outra conta.');

        const token = randomBytes(32).toString('hex');
        await this.prisma.$transaction([
            this.prisma.emailChangeToken.deleteMany({ where: { userId } }),
            this.prisma.emailChangeToken.create({
                data: {
                    userId,
                    newEmail,
                    tokenHash: sha256(token),
                    expiresAt: new Date(Date.now() + EMAIL_TOKEN_TTL_MS),
                },
            }),
        ]);

        // O endereço atual é avisado: se não foi a pessoa, ela sabe e troca a senha
        void this.email.sendEmailChangeConfirmation(newEmail, user.name, token);
        void this.email.sendEmailChangeNotice(user.email, user.name, newEmail);
        return { message: `Enviamos um link para ${newEmail}. O e-mail muda quando você abrir o link.` };
    }

    /** Link do e-mail novo: troca o e-mail e encerra as sessões (é preciso entrar de novo). */
    async confirmEmailChange(token: string) {
        const invalid = new BadRequestException('Link inválido ou expirado. Peça a troca de novo em Configurações.');
        const stored = await this.prisma.emailChangeToken.findUnique({ where: { tokenHash: sha256(token) } });
        if (!stored || stored.usedAt || stored.expiresAt < new Date()) throw invalid;

        await this.prisma.$transaction(async (tx) => {
            // Só um pedido usa o link
            const claimed = await tx.emailChangeToken.updateMany({
                where: { id: stored.id, usedAt: null },
                data: { usedAt: new Date() },
            });
            if (claimed.count === 0) throw invalid;

            const taken = await tx.user.findUnique({ where: { email: stored.newEmail }, select: { id: true } });
            if (taken && taken.id !== stored.userId) {
                throw new ConflictException('Este e-mail passou a ser usado por outra conta.');
            }
            await tx.user.update({ where: { id: stored.userId }, data: { email: stored.newEmail } });
            await tx.refreshToken.deleteMany({ where: { userId: stored.userId } });
            await tx.passwordResetToken.deleteMany({ where: { userId: stored.userId } });
        });

        return { message: 'E-mail atualizado. Entre de novo usando o novo endereço.' };
    }

    /** Encerra as sessões dos outros aparelhos; a deste (do refresh token enviado) continua. */
    async revokeOtherSessions(userId: string, refreshToken: string) {
        const current = await this.prisma.refreshToken.findUnique({
            where: { tokenHash: sha256(refreshToken) },
            select: { userId: true, familyId: true },
        });
        if (!current || current.userId !== userId) {
            throw new BadRequestException('Não foi possível identificar esta sessão. Entre de novo e tente outra vez.');
        }
        const { count } = await this.prisma.refreshToken.deleteMany({
            where: { userId, familyId: { not: current.familyId } },
        });
        return { revoked: count };
    }

    /**
     * Tudo o que a pessoa registrou, num JSON só (portabilidade, LGPD art. 18).
     * Fica de fora o que é segredo ou só técnico: hash da senha, tokens de sessão e de
     * e-mail, endereços de notificação e o id interno do Google.
     */
    async exportData(userId: string) {
        const where = { userId };
        const [user, accounts, categories, transactions, recurrences, budgets, goals, debts, investments, targets, snapshots] =
            await Promise.all([
                this.prisma.user.findUniqueOrThrow({
                    where: { id: userId },
                    select: {
                        name: true,
                        email: true,
                        avatarUrl: true,
                        salaryDay: true,
                        createdAt: true,
                        googleId: true,
                        passwordHash: true,
                    },
                }),
                this.prisma.account.findMany({ where, orderBy: { createdAt: 'asc' } }),
                this.prisma.category.findMany({ where, orderBy: { createdAt: 'asc' } }),
                this.prisma.transaction.findMany({
                    where,
                    orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
                    include: { payslipLines: true },
                }),
                this.prisma.recurrence.findMany({ where, orderBy: { createdAt: 'asc' }, include: { items: true } }),
                this.prisma.budget.findMany({ where, orderBy: { createdAt: 'asc' } }),
                this.prisma.goal.findMany({ where, orderBy: { createdAt: 'asc' }, include: { contributions: true } }),
                this.prisma.debt.findMany({
                    where,
                    orderBy: { createdAt: 'asc' },
                    include: { installments: true, payments: true },
                }),
                this.prisma.investment.findMany({
                    where,
                    orderBy: { createdAt: 'asc' },
                    include: { operations: true, incomes: true },
                }),
                this.prisma.portfolioTarget.findMany({ where }),
                this.prisma.portfolioSnapshot.findMany({ where, orderBy: { date: 'asc' } }),
            ]);

        const { googleId, passwordHash, ...profile } = user;
        return cleanForExport({
            app: 'Capiconta',
            version: EXPORT_VERSION,
            exportedAt: new Date(),
            profile: { ...profile, signInWithGoogle: googleId !== null, hasPassword: passwordHash !== null },
            accounts,
            categories,
            transactions,
            recurrences,
            budgets,
            goals,
            debts,
            investments,
            portfolioTargets: targets,
            portfolioSnapshots: snapshots,
        });
    }

    /**
     * Apaga a conta e todos os dados. Lançamentos e contas fixas vêm primeiro: eles apontam
     * para contas e categorias com bloqueio, e a cascata do usuário esbarraria neles.
     */
    async deleteAccount(userId: string, dto: ConfirmIdentityDto) {
        const user = await this.findUser(userId);
        await this.confirmIdentity(user, dto);

        await this.prisma.$transaction([
            this.prisma.transaction.deleteMany({ where: { userId } }),
            this.prisma.recurrence.deleteMany({ where: { userId } }),
            this.prisma.user.delete({ where: { id: userId } }),
        ]);
    }

    private async findUser(userId: string) {
        return this.prisma.user.findUniqueOrThrow({
            where: { id: userId },
            select: { id: true, name: true, email: true, passwordHash: true },
        });
    }

    /** Senha atual; sem senha (só Google), o e-mail digitado. */
    private async confirmIdentity(user: { email: string; passwordHash: string | null }, dto: ConfirmIdentityDto) {
        if (user.passwordHash) {
            if (!dto.password || !(await bcrypt.compare(dto.password, user.passwordHash))) {
                throw new ForbiddenException('A senha não confere.');
            }
            return;
        }
        if (!dto.confirmEmail || normalizeEmail(dto.confirmEmail) !== user.email) {
            throw new ForbiddenException('Digite o seu e-mail atual para confirmar.');
        }
    }
}