import type { ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'dotenv';

declare global {
    var __E2E_SERVER__: ChildProcess | undefined;
}

export const ROOT = join(__dirname, '..');

export interface E2eEnv {
    databaseUrl: string;
    baseUrl: string;
    /** Variáveis passadas para a API e para o `prisma migrate deploy`. */
    serverEnv: Record<string, string>;
}

/** Lê o .env.test e garante que os testes nunca rodem no banco de desenvolvimento. */
export function loadE2eEnv(): E2eEnv {
    const file = join(ROOT, '.env.test');
    if (!existsSync(file)) {
        throw new Error(
            'Arquivo .env.test não encontrado. Copie o .env.test.example e aponte DATABASE_URL para o banco de testes.',
        );
    }

    const vars = parse(readFileSync(file));
    const databaseUrl = vars.DATABASE_URL ?? '';
    const dbName = databaseUrl ? new URL(databaseUrl).pathname.slice(1) : '';

    if (!/test/i.test(dbName)) {
        throw new Error(
            `O DATABASE_URL do .env.test precisa apontar para um banco com "test" no nome (atual: "${dbName}"). Os testes apagam dados.`,
        );
    }

    const port = vars.E2E_PORT || '3334';

    return {
        databaseUrl,
        baseUrl: `http://127.0.0.1:${port}`,
        serverEnv: {
            ...vars,
            DATABASE_URL: databaseUrl,
            PORT: port,
            // 32+ caracteres e diferentes entre si: a API valida o .env ao subir
            JWT_SECRET: vars.JWT_SECRET || 'e2e-access-secret-apenas-para-testes-0001',
            JWT_REFRESH_SECRET: vars.JWT_REFRESH_SECRET || 'e2e-refresh-secret-apenas-para-testes-0002',
            JWT_EXPIRES_IN: vars.JWT_EXPIRES_IN || '15m',
            JWT_REFRESH_EXPIRES_IN: vars.JWT_REFRESH_EXPIRES_IN || '7d',
            NODE_ENV: 'test',
            FRONTEND_URL: 'http://localhost:3000',
            // Vazio de propósito: nenhum e-mail de verdade sai durante os testes
            RESEND_API_KEY: '',
        },
    };
}