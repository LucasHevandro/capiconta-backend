import { validateEnv } from './env.validation';

/** A3 + A4 do code review: a API subia com .env errado e só falhava no primeiro login. */

const valid = {
    DATABASE_URL: 'postgresql://capi:capi@localhost:5432/capiconta?schema=public',
    FRONTEND_URL: 'http://localhost:3000',
    JWT_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('validateEnv', () => {
    it('aceita o mínimo e completa os padrões', () => {
        expect(validateEnv(valid)).toMatchObject({
            NODE_ENV: 'development',
            PORT: 3333,
            JWT_EXPIRES_IN: '15m',
            JWT_REFRESH_EXPIRES_IN: '7d',
            EMAIL_FROM: 'Capiconta <onboarding@resend.dev>',
            GOOGLE_CLIENT_ID: undefined,
        });
    });

    it('chave vazia do .env.example conta como ausente', () => {
        const env = validateEnv({ ...valid, EMAIL_FROM: '', GOOGLE_CLIENT_ID: '  ', PORT: '' });

        expect(env.EMAIL_FROM).toBe('Capiconta <onboarding@resend.dev>');
        expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
        expect(env.PORT).toBe(3333);
    });

    it('PORT vem como texto do .env e vira número', () => {
        expect(validateEnv({ ...valid, PORT: '8080' }).PORT).toBe(8080);
    });

    it('lê as origens extras do CORS, sem espaços nem barra final', () => {
        const env = validateEnv({ ...valid, CORS_ORIGINS: ' https://capiconta.com.br/ , https://x.vercel.app ' });
        expect(env.CORS_ORIGINS).toEqual(['https://capiconta.com.br', 'https://x.vercel.app']);
        expect(validateEnv(valid).CORS_ORIGINS).toEqual([]);
    });

    it('tira a barra final do FRONTEND_URL (o CORS compara o endereço exato)', () => {
        expect(validateEnv({ ...valid, FRONTEND_URL: 'https://capiconta.app/' }).FRONTEND_URL).toBe(
            'https://capiconta.app',
        );
    });

    it('chaves VAPID: as duas e o subject juntos, ou nenhuma', () => {
        const keys = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' };
        expect(validateEnv({ ...valid, ...keys, VAPID_SUBJECT: 'mailto:eu@capiconta.app' })).toMatchObject(keys);
        expect(() => validateEnv({ ...valid, VAPID_PUBLIC_KEY: 'pub' })).toThrow('vão juntas');
        expect(() => validateEnv({ ...valid, ...keys })).toThrow('VAPID_SUBJECT é obrigatória');
        expect(() => validateEnv({ ...valid, ...keys, VAPID_SUBJECT: 'eu@capiconta.app' })).toThrow('mailto:');
    });

    it('lista todos os problemas de uma vez', () => {
        expect(() => validateEnv({})).toThrow(
            /DATABASE_URL é obrigatória[\s\S]*FRONTEND_URL é obrigatória[\s\S]*JWT_SECRET é obrigatória[\s\S]*JWT_REFRESH_SECRET é obrigatória/,
        );
    });

    it.each([
        ['segredo curto', { JWT_SECRET: 'curto' }, 'JWT_SECRET precisa ter pelo menos 32 caracteres (tem 5)'],
        ['segredos iguais', { JWT_REFRESH_SECRET: 'a'.repeat(32) }, 'precisam ser diferentes'],
        ['duração em formato errado', { JWT_EXPIRES_IN: '15min' }, 'JWT_EXPIRES_IN deve ser número'],
        ['duração em semanas', { JWT_REFRESH_EXPIRES_IN: '1w' }, 'JWT_REFRESH_EXPIRES_IN deve ser número'],
        ['access mais longo que o refresh', { JWT_EXPIRES_IN: '30d' }, 'precisa ser menor que JWT_REFRESH_EXPIRES_IN'],
        ['banco que não é Postgres', { DATABASE_URL: 'mysql://localhost/capi' }, 'DATABASE_URL deve começar'],
        ['frontend sem protocolo', { FRONTEND_URL: 'localhost:3000' }, 'FRONTEND_URL deve ser um endereço'],
        ['porta inválida', { PORT: '99999' }, 'PORT deve ser um número'],
        ['origem extra sem protocolo', { CORS_ORIGINS: 'https://capiconta.com.br, capiconta.vercel.app' }, 'CORS_ORIGINS tem um endereço inválido'],
        ['NODE_ENV desconhecido', { NODE_ENV: 'prod' }, 'NODE_ENV deve ser'],
    ])('recusa %s', (_case, overrides, message) => {
        expect(() => validateEnv({ ...valid, ...overrides })).toThrow(message);
    });
});