// Conta 1 (backend): rotas de dados da conta, troca de e-mail e exclusão.
// Uso, na raiz do backend:  node scripts/conta-1.mjs
import { readFileSync, writeFileSync } from 'node:fs';

function patch(file, edits) {
    const original = readFileSync(file, 'utf8');
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    let text = original.replace(/\r\n/g, '\n');
    for (const [from, to] of edits) {
        const count = text.split(from).length - 1;
        if (count !== 1) throw new Error(`${file}: trecho encontrado ${count} vezes (esperado 1):\n${from}`);
        text = text.replace(from, to);
    }
    writeFileSync(file, eol === '\n' ? text : text.replace(/\n/g, eol));
    console.log('ok', file);
}

patch("prisma/schema.prisma", [
    [
        "\n  goals               Goal[]\n  passwordResetTokens PasswordResetToken[]\n  refreshTokens       RefreshToken[]\n  pushSubscriptions   PushSubscription[]",
        "\n  goals               Goal[]\n  passwordResetTokens PasswordResetToken[]\n  emailChangeTokens   EmailChangeToken[]\n  refreshTokens       RefreshToken[]\n  pushSubscriptions   PushSubscription[]"
    ],
    [
        "\n  user User @relation(fields: [userId], references: [id], onDelete: Cascade)\n\n  @@index([userId])\n  @@map(\"password_reset_tokens\")\n}\n\nmodel RefreshToken {\n  id        String    @id @default(uuid())",
        "\n  user User @relation(fields: [userId], references: [id], onDelete: Cascade)\n\n  @@index([userId])\n  @@map(\"password_reset_tokens\")\n}\n\n/// Pedido de troca de e-mail: vale quando a pessoa abre o link enviado para o endereço novo\nmodel EmailChangeToken {\n  id        String    @id @default(uuid())\n  userId    String    @map(\"user_id\")\n  newEmail  String    @map(\"new_email\")\n  tokenHash String    @unique @map(\"token_hash\")\n  expiresAt DateTime  @map(\"expires_at\")\n  usedAt    DateTime? @map(\"used_at\")\n  createdAt DateTime  @default(now()) @map(\"created_at\")\n\n  user User @relation(fields: [userId], references: [id], onDelete: Cascade)\n\n  @@index([userId])\n  @@map(\"email_change_tokens\")\n}\n\nmodel RefreshToken {\n  id        String    @id @default(uuid())"
    ]
]);

patch("src/auth/auth.module.ts", [
    [
        "\nimport { AuthController } from './auth.controller';\nimport { AuthService } from './auth.service';\nimport { JwtStrategy } from './strategies/jwt.strategy';",
        "\nimport { AuthController } from './auth.controller';\nimport { AuthService } from './auth.service';\nimport { ProfileController } from './profile.controller';\nimport { ProfileService } from './profile.service';\nimport { JwtStrategy } from './strategies/jwt.strategy';"
    ],
    [
        "\n        JwtModule.register({}), // secrets passados no service\n    ],\n    controllers: [AuthController],\n    providers: [AuthService, JwtStrategy, JwtRefreshStrategy],\n    exports: [AuthService],",
        "\n        JwtModule.register({}), // secrets passados no service\n    ],\n    controllers: [AuthController, ProfileController],\n    providers: [AuthService, ProfileService, JwtStrategy, JwtRefreshStrategy],\n    exports: [AuthService],"
    ]
]);

patch("src/auth/auth.service.ts", [
    [
        "\n    /** Login, cadastro, Google e troca de senha: abre uma sessão nova. */\n    private async generateTokens(userId: string, email: string) {",
        "\n    /** Sessão nova (família de refresh token nova), como num login: usada depois de trocar a senha. */\n    startSession(userId: string, email: string) {\n        return this.generateTokens(userId, email);\n    }\n\n    /** Login, cadastro, Google e troca de senha: abre uma sessão nova. */\n    private async generateTokens(userId: string, email: string) {"
    ]
]);

patch("src/email/email.service.ts", [
    [
        "\n        return this.send(to, 'Redefinição de senha da Capiconta', html, url);\n    }\n\n    private async send(to: string, subject: string, html: string, link?: string) {",
        "\n        return this.send(to, 'Redefinição de senha da Capiconta', html, url);\n    }\n\n    /** Link para confirmar o e-mail novo (só vale depois de aberto). */\n    async sendEmailChangeConfirmation(to: string, name: string, token: string) {\n        const url = `${this.frontendUrl}/confirmar-email?token=${token}`;\n        const html = `\n      <div style=\"font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#15201C\">\n        <h2 style=\"margin:0 0 12px\">Confirme seu novo e-mail</h2>\n        <p>Oi, ${this.escape(name)}! Recebemos um pedido para usar este endereço na sua conta da Capiconta.</p>\n        <p style=\"margin:24px 0\">\n          <a href=\"${url}\" style=\"background:#12221D;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600\">\n            Confirmar e-mail\n          </a>\n        </p>\n        <p style=\"font-size:14px;color:#5B6762\">O link vale por 1 hora. Depois de confirmar, entre de novo com este e-mail. Se não foi você, ignore esta mensagem.</p>\n      </div>`;\n        return this.send(to, 'Confirme seu novo e-mail na Capiconta', html, url);\n    }\n\n    /** Aviso no endereço atual: se não foi a pessoa, ela fica sabendo. */\n    async sendEmailChangeNotice(to: string, name: string, newEmail: string) {\n        const html = `\n      <div style=\"font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#15201C\">\n        <h2 style=\"margin:0 0 12px\">Pedido de troca de e-mail</h2>\n        <p>Oi, ${this.escape(name)}! Pediram para trocar o e-mail da sua conta da Capiconta para <b>${this.escape(newEmail)}</b>.</p>\n        <p style=\"font-size:14px;color:#5B6762\">A troca só vale depois de confirmada no endereço novo. Se não foi você, troque sua senha agora em Configurações › Conta, ou use \"Esqueci minha senha\".</p>\n      </div>`;\n        return this.send(to, 'Pedido de troca de e-mail na Capiconta', html);\n    }\n\n    private async send(to: string, subject: string, html: string, link?: string) {"
    ]
]);