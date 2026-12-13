import { DURATION_REGEX, parseDuration } from './duration';

const MIN_SECRET_LENGTH = 32;
const NODE_ENVS = ['development', 'production', 'test'] as const;

export interface Env {
    NODE_ENV: (typeof NODE_ENVS)[number];
    PORT: number;
    DATABASE_URL: string;
    FRONTEND_URL: string;
    JWT_SECRET: string;
    JWT_REFRESH_SECRET: string;
    JWT_EXPIRES_IN: string;
    JWT_REFRESH_EXPIRES_IN: string;
    GOOGLE_CLIENT_ID?: string;
    RESEND_API_KEY?: string;
    EMAIL_FROM: string;
    /** Para onde vão as respostas aos e-mails do app (ex.: contato@…). Sem ele, para o remetente */
    EMAIL_REPLY_TO?: string;
    /** Outros endereços aceitos pelo CORS além do FRONTEND_URL (prévias da Vercel, domínio sem www) */
    CORS_ORIGINS: string[];
    /** Notificações push: as três juntas, ou nenhuma (push desligado) */
    VAPID_PUBLIC_KEY?: string;
    VAPID_PRIVATE_KEY?: string;
    VAPID_SUBJECT?: string;
    /** Cotações da B3 (brapi.dev). Sem ele, só PETR4, MGLU3, VALE3 e ITUB4. */
    BRAPI_TOKEN?: string;
    /** Chave Demo da CoinGecko (opcional; sem ela o limite é menor). */
    COINGECKO_API_KEY?: string;
}

/**
 * Validação das variáveis de ambiente na subida (ConfigModule.forRoot({ validate })).
 * Junta todos os problemas numa mensagem só e impede a API de iniciar com configuração
 * errada, em vez de falhar no primeiro login.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
    const errors: string[] = [];

    // Vazio conta como ausente: o .env.example vem com várias chaves "".
    const read = (key: string) => {
        const value = raw[key];
        if (typeof value === 'number' || typeof value === 'boolean') return String(value);
        if (typeof value !== 'string') return undefined;
        const text = value.trim();
        return text === '' ? undefined : text;
    };
    const required = (key: string) => {
        const value = read(key);
        if (!value) errors.push(`${key} é obrigatória.`);
        return value ?? '';
    };

    const nodeEnv = read('NODE_ENV') ?? 'development';
    if (!NODE_ENVS.includes(nodeEnv as Env['NODE_ENV'])) {
        errors.push(`NODE_ENV deve ser ${NODE_ENVS.join(', ')} (atual: "${nodeEnv}").`);
    }

    const portText = read('PORT') ?? '3333';
    const port = Number(portText);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        errors.push(`PORT deve ser um número entre 1 e 65535 (atual: "${portText}").`);
    }

    const databaseUrl = required('DATABASE_URL');
    if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) {
        errors.push('DATABASE_URL deve começar com postgresql://.');
    }

    const frontendUrl = required('FRONTEND_URL');
    if (frontendUrl && !isHttpUrl(frontendUrl)) {
        errors.push(`FRONTEND_URL deve ser um endereço http(s) (atual: "${frontendUrl}").`);
    }

    // Lista separada por vírgula; vazia = só o FRONTEND_URL
    const corsOrigins = (read('CORS_ORIGINS') ?? '')
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean);
    for (const origin of corsOrigins) {
        if (!isHttpUrl(origin)) errors.push(`CORS_ORIGINS tem um endereço inválido: "${origin}".`);
    }

    const jwtSecret = required('JWT_SECRET');
    const refreshSecret = required('JWT_REFRESH_SECRET');
    for (const [key, value] of [
        ['JWT_SECRET', jwtSecret],
        ['JWT_REFRESH_SECRET', refreshSecret],
    ] as const) {
        if (value && value.length < MIN_SECRET_LENGTH) {
            errors.push(`${key} precisa ter pelo menos ${MIN_SECRET_LENGTH} caracteres (tem ${value.length}).`);
        }
    }
    if (jwtSecret && jwtSecret === refreshSecret) {
        // Iguais, um refresh token passaria como access token (e vice-versa)
        errors.push('JWT_SECRET e JWT_REFRESH_SECRET precisam ser diferentes.');
    }

    const accessExpires = read('JWT_EXPIRES_IN') ?? '15m';
    const refreshExpires = read('JWT_REFRESH_EXPIRES_IN') ?? '7d';
    const accessOk = checkDuration('JWT_EXPIRES_IN', accessExpires, errors);
    const refreshOk = checkDuration('JWT_REFRESH_EXPIRES_IN', refreshExpires, errors);
    if (accessOk && refreshOk && parseDuration(accessExpires) >= parseDuration(refreshExpires)) {
        errors.push(
            `JWT_EXPIRES_IN (${accessExpires}) precisa ser menor que JWT_REFRESH_EXPIRES_IN (${refreshExpires}).`,
        );
    }

    const vapidPublic = read('VAPID_PUBLIC_KEY');
    const vapidPrivate = read('VAPID_PRIVATE_KEY');
    const vapidSubject = read('VAPID_SUBJECT');
    if (Boolean(vapidPublic) !== Boolean(vapidPrivate)) {
        errors.push('VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY vão juntas: preencha as duas ou nenhuma.');
    }
    if (vapidPublic && !vapidSubject) {
        errors.push('VAPID_SUBJECT é obrigatória com as chaves VAPID (mailto:voce@exemplo.com ou https://…).');
    }
    if (vapidSubject && !/^(mailto:.+@.+|https:\/\/.+)$/.test(vapidSubject)) {
        errors.push(`VAPID_SUBJECT deve ser mailto:… ou https://… (atual: "${vapidSubject}").`);
    }

    if (errors.length > 0) {
        throw new Error(
            `Configuração inválida no .env:\n${errors.map((e) => `  - ${e}`).join('\n')}\n` +
            'Veja o .env.example.',
        );
    }

    return {
        NODE_ENV: nodeEnv as Env['NODE_ENV'],
        PORT: port,
        DATABASE_URL: databaseUrl,
        FRONTEND_URL: frontendUrl.replace(/\/+$/, ''),
        JWT_SECRET: jwtSecret,
        JWT_REFRESH_SECRET: refreshSecret,
        JWT_EXPIRES_IN: accessExpires,
        JWT_REFRESH_EXPIRES_IN: refreshExpires,
        GOOGLE_CLIENT_ID: read('GOOGLE_CLIENT_ID'),
        RESEND_API_KEY: read('RESEND_API_KEY'),
        EMAIL_FROM: read('EMAIL_FROM') ?? 'Capiconta <onboarding@resend.dev>',
        EMAIL_REPLY_TO: read('EMAIL_REPLY_TO'),
        CORS_ORIGINS: corsOrigins,
        VAPID_PUBLIC_KEY: vapidPublic,
        VAPID_PRIVATE_KEY: vapidPrivate,
        VAPID_SUBJECT: vapidSubject,
        BRAPI_TOKEN: read('BRAPI_TOKEN'),
        COINGECKO_API_KEY: read('COINGECKO_API_KEY'),
    };
}

function checkDuration(key: string, value: string, errors: string[]) {
    if (DURATION_REGEX.test(value) && Number(value.slice(0, -1)) > 0) return true;
    errors.push(`${key} deve ser número + s, m, h ou d, como 15m ou 7d (atual: "${value}").`);
    return false;
}

function isHttpUrl(value: string) {
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}