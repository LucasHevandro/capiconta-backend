import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

@Injectable()
export class EmailService {
    private readonly logger = new Logger(EmailService.name);
    private readonly resend: Resend | null = null;
    private readonly from: string;
    private readonly frontendUrl: string;
    private readonly isProduction: boolean;

    constructor(config: ConfigService) {
        this.isProduction = config.get<string>('NODE_ENV') === 'production';
        const apiKey = config.get<string>('RESEND_API_KEY');
        this.from = config.get<string>(
            'EMAIL_FROM',
            'Capiconta <onboarding@resend.dev>',
        );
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