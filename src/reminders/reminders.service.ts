import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import * as webpush from 'web-push';
import { PrismaService } from '../prisma/prisma.service';
import { OverviewService } from '../overview/overview.service';
import { ReportsService } from '../reports/reports.service';
import { EmailService } from '../email/email.service';
import { currentMonth, toDateOnly, todayDateOnly } from '../common/month';
import { PushSubscriptionDto } from './dto/push-subscription.dto';
import { addDays, reminderMessage, type ReminderMessage } from './reminder-message';
import { monthlySummary, previousMonth } from './monthly-summary';

/** Ao abrir a notificação, o app vai para o Início, onde estão as próximas contas. */
const REMINDER_URL = '/inicio';
/** Lembrete de hoje não vale mais amanhã: o serviço de push descarta depois de 12 h. */
const TTL_SECONDS = 12 * 60 * 60;

interface PushPayload extends ReminderMessage {
    url: string;
    tag: string;
}

@Injectable()
export class RemindersService {
    private readonly logger = new Logger(RemindersService.name);
    private readonly publicKey: string | null;

    constructor(
        private prisma: PrismaService,
        private overview: OverviewService,
        private reports: ReportsService,
        private email: EmailService,
        config: ConfigService,
    ) {
        const publicKey = config.get<string>('VAPID_PUBLIC_KEY');
        const privateKey = config.get<string>('VAPID_PRIVATE_KEY');
        const subject = config.get<string>('VAPID_SUBJECT');
        if (publicKey && privateKey && subject) {
            webpush.setVapidDetails(subject, publicKey, privateKey);
            this.publicKey = publicKey;
        } else {
            this.publicKey = null;
            this.logger.warn('VAPID_* não configuradas: notificações push desligadas.');
        }
    }

    /** Chave pública que o navegador usa ao se inscrever; null quando o push está desligado. */
    getPublicKey() {
        return { publicKey: this.publicKey };
    }

    async subscribe(userId: string, dto: PushSubscriptionDto, userAgent?: string) {
        this.assertEnabled();
        // O mesmo aparelho pode ter sido de outra conta (logout e login com outra): passa para esta
        await this.prisma.pushSubscription.upsert({
            where: { endpoint: dto.endpoint },
            create: {
                userId,
                endpoint: dto.endpoint,
                p256dh: dto.keys.p256dh,
                auth: dto.keys.auth,
                userAgent: userAgent?.slice(0, 300),
            },
            update: { userId, p256dh: dto.keys.p256dh, auth: dto.keys.auth, userAgent: userAgent?.slice(0, 300) },
        });
    }

    async unsubscribe(userId: string, endpoint: string) {
        await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
    }

    /** Notificação de teste, para conferir que chega neste aparelho. */
    async sendTest(userId: string) {
        this.assertEnabled();
        const sent = await this.sendToUser(userId, {
            title: 'Lembretes ligados',
            body: 'É assim que os avisos de contas para hoje e amanhã vão aparecer.',
            url: REMINDER_URL,
            tag: 'capiconta-teste',
        });
        return { sent };
    }

    /**
     * Lembrete diário. Roda de meia em meia hora entre 8h e 21h (horário de Brasília) e cada
     * pessoa recebe no máximo um por dia: se a API reiniciar às 8h, sai na rodada seguinte.
     */
    @Cron('0,30 8-21 * * *', { timeZone: 'America/Sao_Paulo' })
    async sendDailyReminders() {
        if (!this.publicKey) return;
        const today = todayDateOnly();
        const todayDate = toDateOnly(today);

        const users = await this.prisma.user.findMany({
            where: {
                pushSubscriptions: { some: {} },
                OR: [{ remindedOn: null }, { remindedOn: { lt: todayDate } }],
            },
            select: { id: true },
        });

        for (const { id } of users) {
            try {
                // Marca antes de enviar e só segue quem conseguiu marcar: duas rodadas ao mesmo tempo não duplicam
                const claimed = await this.prisma.user.updateMany({
                    where: { id, OR: [{ remindedOn: null }, { remindedOn: { lt: todayDate } }] },
                    data: { remindedOn: todayDate },
                });
                if (claimed.count === 0) continue;

                const items = await this.overview.upcoming(id, today, addDays(today, 1), currentMonth());
                const message = reminderMessage(items, today);
                if (message) await this.sendToUser(id, { ...message, url: REMINDER_URL, tag: 'capiconta-lembrete' });
            } catch (error) {
                this.logger.error(`Lembrete do usuário ${id} falhou: ${(error as Error).message}`);
            }
        }
    }

    /**
     * Resumo do mês que fechou, por e-mail e notificação. Roda às 9h dos dias 1 a 3 (horário de
     * Brasília): se a API estiver fora no dia 1, sai no seguinte. Cada pessoa recebe um por mês,
     * só se ligou o resumo (vem ligado) e se teve movimento no mês.
     */
    @Cron('0 9 1-3 * *', { timeZone: 'America/Sao_Paulo' })
    async sendMonthlySummaries() {
        const month = previousMonth(currentMonth());
        const users = await this.prisma.user.findMany({
            where: { monthlySummary: true, OR: [{ summarySentFor: null }, { summarySentFor: { not: month } }] },
            select: { id: true, name: true, email: true },
        });

        for (const user of users) {
            try {
                // Marca antes de enviar: duas rodadas ao mesmo tempo não duplicam
                const claimed = await this.prisma.user.updateMany({
                    where: { id: user.id, OR: [{ summarySentFor: null }, { summarySentFor: { not: month } }] },
                    data: { summarySentFor: month },
                });
                if (claimed.count === 0) continue;

                const report = await this.reports.monthly(user.id, 2, month);
                const summary = monthlySummary({
                    month,
                    income: Number(report.income[1]),
                    expense: Number(report.expense[1]),
                    previous: { income: Number(report.income[0]), expense: Number(report.expense[0]) },
                    categories: report.categories
                        .map((c) => ({
                            name: c.category?.name ?? 'Sem categoria',
                            amount: Number(c.values[1]),
                            previous: Number(c.values[0]),
                        }))
                        .filter((c) => c.amount > 0)
                        .sort((a, b) => b.amount - a.amount),
                });
                if (!summary) continue;

                await this.email.sendMonthlySummary(user.email, user.name.split(' ')[0], summary);
                if (this.publicKey) {
                    await this.sendToUser(user.id, {
                        title: summary.pushTitle,
                        body: summary.pushBody,
                        url: '/relatorios',
                        tag: 'capiconta-resumo',
                    });
                }
            } catch (error) {
                this.logger.error(`Resumo do mês do usuário ${user.id} falhou: ${(error as Error).message}`);
            }
        }
    }

    /** Envia para todos os aparelhos da pessoa; apaga os que o serviço de push diz não existirem mais. */
    private async sendToUser(userId: string, payload: PushPayload) {
        const subscriptions = await this.prisma.pushSubscription.findMany({ where: { userId } });
        let sent = 0;
        for (const s of subscriptions) {
            try {
                await webpush.sendNotification(
                    { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                    JSON.stringify(payload),
                    { TTL: TTL_SECONDS, timeout: 10_000 },
                );
                sent++;
            } catch (error) {
                const status = (error as { statusCode?: number }).statusCode;
                if (status === 404 || status === 410) {
                    await this.prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
                } else {
                    this.logger.warn(`Push para ${new URL(s.endpoint).hostname} falhou (${status ?? 'sem status'})`);
                }
            }
        }
        return sent;
    }

    private assertEnabled() {
        if (!this.publicKey) throw new ServiceUnavailableException('As notificações não estão disponíveis no momento.');
    }
}