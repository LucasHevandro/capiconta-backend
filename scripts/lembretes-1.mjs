// Lembretes 1 (backend): inscrição de aparelhos, envio push e lembrete diário.
// Uso, na raiz do backend:  node scripts/lembretes-1.mjs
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

patch(".env.example", [
    [
        "\n# Opcionais: sem a chave, os e-mails só aparecem no log\nRESEND_API_KEY=\"\"\nEMAIL_FROM=\"\"\n\n# Endereço do frontend (CORS e links dos e-mails). Obrigatório.",
        "\n# Opcionais: sem a chave, os e-mails só aparecem no log\nRESEND_API_KEY=\"\"\nEMAIL_FROM=\"\"\n\n# Opcionais: notificações push (lembretes). Sem as chaves, ficam desligadas.\n# Para gerar as chaves: npx web-push generate-vapid-keys\n# VAPID_SUBJECT: um contato, mailto:voce@exemplo.com ou https://…\nVAPID_PUBLIC_KEY=\"\"\nVAPID_PRIVATE_KEY=\"\"\nVAPID_SUBJECT=\"\"\n\n# Endereço do frontend (CORS e links dos e-mails). Obrigatório."
    ]
]);

patch("prisma/schema.prisma", [
    [
        "\n  salaryDay    Int?     @map(\"salary_day\") // dia que começa o \"mês financeiro\" (1–28)\n  createdAt    DateTime @default(now()) @map(\"created_at\")\n  updatedAt    DateTime @updatedAt @map(\"updated_at\")",
        "\n  salaryDay    Int?     @map(\"salary_day\") // dia que começa o \"mês financeiro\" (1–28)\n  remindedOn   DateTime? @map(\"reminded_on\") @db.Date // último dia em que o lembrete diário foi enviado\n  createdAt    DateTime @default(now()) @map(\"created_at\")\n  updatedAt    DateTime @updatedAt @map(\"updated_at\")"
    ],
    [
        "\n  passwordResetTokens PasswordResetToken[]\n  refreshTokens       RefreshToken[]\n\n  @@map(\"users\")\n}\n\nmodel PasswordResetToken {\n  id        String    @id @default(uuid())",
        "\n  passwordResetTokens PasswordResetToken[]\n  refreshTokens       RefreshToken[]\n  pushSubscriptions   PushSubscription[]\n\n  @@map(\"users\")\n}\n\n/// Aparelho que recebe os lembretes (PushSubscription do navegador)\nmodel PushSubscription {\n  id        String   @id @default(uuid())\n  userId    String   @map(\"user_id\")\n  endpoint  String   @unique\n  p256dh    String\n  auth      String\n  userAgent String?  @map(\"user_agent\")\n  createdAt DateTime @default(now()) @map(\"created_at\")\n\n  user User @relation(fields: [userId], references: [id], onDelete: Cascade)\n\n  @@index([userId])\n  @@map(\"push_subscriptions\")\n}\n\nmodel PasswordResetToken {\n  id        String    @id @default(uuid())"
    ]
]);

patch("src/app.module.ts", [
    [
        "\nimport { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';\nimport { PrismaModule } from './prisma/prisma.module';\nimport { EmailModule } from './email/email.module';",
        "\nimport { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';\nimport { ScheduleModule } from '@nestjs/schedule';\nimport { PrismaModule } from './prisma/prisma.module';\nimport { EmailModule } from './email/email.module';"
    ],
    [
        "\nimport { HealthModule } from './health/health.module';\nimport { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';",
        "\nimport { HealthModule } from './health/health.module';\nimport { RemindersModule } from './reminders/reminders.module';\nimport { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';"
    ],
    [
        "\n    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),\n    PrismaModule,\n    EmailModule,\n    AuthModule,\n    AccountsModule,",
        "\n    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),\n    ScheduleModule.forRoot(),\n    PrismaModule,\n    EmailModule,\n    AuthModule,\n    AccountsModule,"
    ],
    [
        "\n    BudgetsModule,\n    GoalsModule,\n    OverviewModule,\n    HealthModule,\n  ],\n  providers: [\n    { provide: APP_GUARD, useClass: ThrottlerGuard },",
        "\n    BudgetsModule,\n    GoalsModule,\n    OverviewModule,\n    HealthModule,\n    RemindersModule,\n  ],\n  providers: [\n    { provide: APP_GUARD, useClass: ThrottlerGuard },"
    ]
]);

patch("src/config/env.validation.spec.ts", [
    [
        "\n            'https://capiconta.app',\n        );\n    });\n\n    it('lista todos os problemas de uma vez', () => {\n        expect(() => validateEnv({})).toThrow(",
        "\n            'https://capiconta.app',\n        );\n    });\n\n    it('chaves VAPID: as duas e o subject juntos, ou nenhuma', () => {\n        const keys = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' };\n        expect(validateEnv({ ...valid, ...keys, VAPID_SUBJECT: 'mailto:eu@capiconta.app' })).toMatchObject(keys);\n        expect(() => validateEnv({ ...valid, VAPID_PUBLIC_KEY: 'pub' })).toThrow('vão juntas');\n        expect(() => validateEnv({ ...valid, ...keys })).toThrow('VAPID_SUBJECT é obrigatória');\n        expect(() => validateEnv({ ...valid, ...keys, VAPID_SUBJECT: 'eu@capiconta.app' })).toThrow('mailto:');\n    });\n\n    it('lista todos os problemas de uma vez', () => {\n        expect(() => validateEnv({})).toThrow("
    ]
]);

patch("src/config/env.validation.ts", [
    [
        "\n    GOOGLE_CLIENT_ID?: string;\n    RESEND_API_KEY?: string;\n    EMAIL_FROM: string;\n}\n\n/**\n * Validação das variáveis de ambiente na subida (ConfigModule.forRoot({ validate })).",
        "\n    GOOGLE_CLIENT_ID?: string;\n    RESEND_API_KEY?: string;\n    EMAIL_FROM: string;\n    /** Notificações push: as três juntas, ou nenhuma (push desligado) */\n    VAPID_PUBLIC_KEY?: string;\n    VAPID_PRIVATE_KEY?: string;\n    VAPID_SUBJECT?: string;\n}\n\n/**\n * Validação das variáveis de ambiente na subida (ConfigModule.forRoot({ validate }))."
    ],
    [
        "\n            `JWT_EXPIRES_IN (${accessExpires}) precisa ser menor que JWT_REFRESH_EXPIRES_IN (${refreshExpires}).`,\n        );\n    }\n\n    if (errors.length > 0) {\n        throw new Error(\n            `Configuração inválida no .env:\\n${errors.map((e) => `  - ${e}`).join('\\n')}\\n` +",
        "\n            `JWT_EXPIRES_IN (${accessExpires}) precisa ser menor que JWT_REFRESH_EXPIRES_IN (${refreshExpires}).`,\n        );\n    }\n\n    const vapidPublic = read('VAPID_PUBLIC_KEY');\n    const vapidPrivate = read('VAPID_PRIVATE_KEY');\n    const vapidSubject = read('VAPID_SUBJECT');\n    if (Boolean(vapidPublic) !== Boolean(vapidPrivate)) {\n        errors.push('VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY vão juntas: preencha as duas ou nenhuma.');\n    }\n    if (vapidPublic && !vapidSubject) {\n        errors.push('VAPID_SUBJECT é obrigatória com as chaves VAPID (mailto:voce@exemplo.com ou https://…).');\n    }\n    if (vapidSubject && !/^(mailto:.+@.+|https:\\/\\/.+)$/.test(vapidSubject)) {\n        errors.push(`VAPID_SUBJECT deve ser mailto:… ou https://… (atual: \"${vapidSubject}\").`);\n    }\n\n    if (errors.length > 0) {\n        throw new Error(\n            `Configuração inválida no .env:\\n${errors.map((e) => `  - ${e}`).join('\\n')}\\n` +"
    ],
    [
        "\n        EMAIL_FROM: read('EMAIL_FROM') ?? 'Capiconta <onboarding@resend.dev>',\n    };\n}\n\nfunction checkDuration(key: string, value: string, errors: string[]) {",
        "\n        EMAIL_FROM: read('EMAIL_FROM') ?? 'Capiconta <onboarding@resend.dev>',\n        VAPID_PUBLIC_KEY: vapidPublic,\n        VAPID_PRIVATE_KEY: vapidPrivate,\n        VAPID_SUBJECT: vapidSubject,\n    };\n}\n\nfunction checkDuration(key: string, value: string, errors: string[]) {"
    ]
]);

patch("src/overview/overview.module.ts", [
    [
        "\n    controllers: [OverviewController],\n    providers: [OverviewService],\n})\nexport class OverviewModule { }",
        "\n    controllers: [OverviewController],\n    providers: [OverviewService],\n    exports: [OverviewService],\n})\nexport class OverviewModule { }"
    ]
]);

patch("src/overview/overview.service.ts", [
    [
        "\n    /** O que vence até o horizonte (e o que já venceu e não foi pago). */\n    private async upcoming(userId: string, today: string, horizon: string, month: string): Promise<Upcoming[]> {",
        "\n    /** O que vence até o horizonte (e o que já venceu e não foi pago). Usado também pelos lembretes. */\n    async upcoming(userId: string, today: string, horizon: string, month: string): Promise<Upcoming[]> {"
    ]
]);