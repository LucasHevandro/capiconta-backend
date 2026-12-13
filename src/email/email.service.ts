import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class EmailService {
    private readonly logger = new Logger(EmailService.name);
    private readonly resend: Resend | null = null;
    private readonly from: string;
    private readonly replyTo: string | undefined;
    private readonly frontendUrl: string;
    private readonly isProduction: boolean;

    constructor(config: ConfigService) {
        this.isProduction = config.get<string>('NODE_ENV') === 'production';
        const apiKey = config.get<string>('RESEND_API_KEY');
        this.from = config.get<string>(
            'EMAIL_FROM',
            'Capiconta <onboarding@resend.dev>',
        );
        this.replyTo = config.get<string>('EMAIL_REPLY_TO') || undefined;
        this.frontendUrl = config.get<string>(
            'FRONTEND_URL',
            'http://localhost:3000',
        );

        if (apiKey) {
            this.resend = new Resend(apiKey);
        } else {
            this.logger.warn(
                'RESEND_API_KEY não configurada: e-mails serão só registrados no log.',
            );
        }
    }

    async sendPasswordReset(to: string, name: string, token: string) {
        const url = `${this.frontendUrl}/redefinir-senha?token=${token}`;
        const html = `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#15201C">
        <h2 style="margin:0 0 12px">Redefinir sua senha</h2>
        <p>Oi, ${this.escape(name)}! Recebemos um pedido para redefinir a senha da sua conta na Capiconta.</p>
        <p style="margin:24px 0">
          <a href="${url}" style="background:#12221D;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">
            Criar nova senha
          </a>
        </p>
        <p style="font-size:14px;color:#5B6762">O link vale por 15 minutos e só pode ser usado uma vez. Se não foi você, ignore este e-mail: sua senha continua a mesma.</p>
      </div>`;

        return this.send(to, 'Redefinição de senha da Capiconta', html, url);
    }

    /** Link para confirmar o e-mail novo (só vale depois de aberto). */
    async sendEmailChangeConfirmation(to: string, name: string, token: string) {
        const url = `${this.frontendUrl}/confirmar-email?token=${token}`;
        const html = `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#15201C">
        <h2 style="margin:0 0 12px">Confirme seu novo e-mail</h2>
        <p>Oi, ${this.escape(name)}! Recebemos um pedido para usar este endereço na sua conta da Capiconta.</p>
        <p style="margin:24px 0">
          <a href="${url}" style="background:#12221D;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">
            Confirmar e-mail
          </a>
        </p>
        <p style="font-size:14px;color:#5B6762">O link vale por 1 hora. Depois de confirmar, entre de novo com este e-mail. Se não foi você, ignore esta mensagem.</p>
      </div>`;
        return this.send(to, 'Confirme seu novo e-mail na Capiconta', html, url);
    }

    /** Aviso no endereço atual: se não foi a pessoa, ela fica sabendo. */
    async sendEmailChangeNotice(to: string, name: string, newEmail: string) {
        const html = `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#15201C">
        <h2 style="margin:0 0 12px">Pedido de troca de e-mail</h2>
        <p>Oi, ${this.escape(name)}! Pediram para trocar o e-mail da sua conta da Capiconta para <b>${this.escape(newEmail)}</b>.</p>
        <p style="font-size:14px;color:#5B6762">A troca só vale depois de confirmada no endereço novo. Se não foi você, troque sua senha agora em Configurações › Conta, ou use "Esqueci minha senha".</p>
      </div>`;
        return this.send(to, 'Pedido de troca de e-mail na Capiconta', html);
    }

    /** Resumo do mês que fechou; o link leva aos relatórios. */
    async sendMonthlySummary(to: string, name: string, summary: { subject: string; headline: string; highlights: string[] }) {
        const url = `${this.frontendUrl}/relatorios`;
        const items = summary.highlights.map((h) => `<li style="margin:0 0 8px">${this.escape(h)}</li>`).join('');
        const html = `
      <div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#15201C">
        <p style="margin:0 0 4px;color:#5B6762">Oi, ${this.escape(name)}!</p>
        <h2 style="margin:0 0 16px">${this.escape(summary.headline)}</h2>
        <ul style="padding-left:20px;margin:0 0 24px">${items}</ul>
        <p style="margin:0 0 24px">
          <a href="${url}" style="background:#12221D;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">
            Ver o relatório completo
          </a>
        </p>
        <p style="font-size:13px;color:#5B6762">Para não receber mais este resumo, desligue em Configurações › Lembretes.</p>
      </div>`;
        return this.send(to, summary.subject, html);
    }

    private async send(to: string, subject: string, html: string, link?: string) {
        if (!this.resend) {
            // O link de redefinição leva o token: em produção ele nunca vai para o log,
            // senão quem lê o log consegue trocar a senha da pessoa
            const shownLink = link && !this.isProduction ? ` | link: ${link}` : '';
            this.logger.log(`[e-mail simulado] para: ${to} | assunto: ${subject}${shownLink}`);
            return false;
        }

        try {
            const { error } = await this.resend.emails.send({
                from: this.from,
                ...(this.replyTo && { replyTo: this.replyTo }),
                to,
                subject,
                html,
            });
            if (error) {
                this.logger.error(`Falha ao enviar e-mail para ${to}: ${error.message}`);
                return false;
            }
            return true;
        } catch (err) {
            // Falha de e-mail nunca derruba a operação principal
            this.logger.error(
                `Erro inesperado ao enviar e-mail para ${to}`,
                err instanceof Error ? err.stack : String(err),
            );
            return false;
        }
    }

    private escape(value: string) {
        return value.replace(
            /[&<>"']/g,
            (c) =>
                ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
        );
    }
}