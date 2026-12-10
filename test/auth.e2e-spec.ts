import { randomBytes, createHash } from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { loadE2eEnv } from './e2e-env';

interface PublicUser {
    id: string;
    name: string;
    email: string;
    avatarUrl: string | null;
    salaryDay: number | null;
    onboardedAt: string | null;
}

interface AuthBody {
    user: PublicUser;
    accessToken: string;
    refreshToken: string;
}

const env = loadE2eEnv();
const API = '/api/v1';
const DOMAIN = 'e2e.capiconta.test';
const PASSWORD = 'SenhaForte123';
const NEW_PASSWORD = 'OutraSenha456';

let db: Pool;
let ip = '';
let ipSeq = 0;
let emailSeq = 0;

// Cada teste usa um IP próprio (X-Forwarded-For + trust proxy), assim o
// limite de 5 cadastros/logins por minuto não vaza de um teste para outro.
beforeEach(() => {
    ipSeq += 1;
    ip = `10.77.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
});

const post = (path: string) =>
    request(env.baseUrl).post(API + path).set('X-Forwarded-For', ip);
const get = (path: string) =>
    request(env.baseUrl).get(API + path).set('X-Forwarded-For', ip);
const bearer = (token: string) => `Bearer ${token}`;
const sha256 = (value: string) =>
    createHash('sha256').update(value).digest('hex');

function newEmail(prefix = 'pessoa') {
    emailSeq += 1;
    return `${prefix}.${Date.now()}.${emailSeq}@${DOMAIN}`;
}

async function registerUser(overrides: Record<string, unknown> = {}) {
    const payload = {
        name: 'Pessoa E2E',
        email: newEmail(),
        password: PASSWORD,
        ...overrides,
    };
    const res = await post('/auth/register').send(payload).expect(201);
    return { email: payload.email, body: res.body as AuthBody };
}

function login(email: string, password = PASSWORD) {
    return post('/auth/login').send({ email, password });
}

/** Cria um token de redefinição direto no banco (o e-mail não sai nos testes). */
async function createResetToken(userId: string, expired = false) {
    const token = randomBytes(32).toString('hex');
    const offset = expired ? "- interval '1 minute'" : "+ interval '15 minutes'";
    // Prisma grava TIMESTAMP sem fuso em UTC
    await db.query(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
     VALUES (gen_random_uuid()::text, $1, $2, (now() AT TIME ZONE 'UTC') ${offset})`,
        [userId, sha256(token)],
    );
    return token;
}

async function cleanup() {
    await db.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
}

beforeAll(async () => {
    db = new Pool({ connectionString: env.databaseUrl });
    await cleanup();
});

afterAll(async () => {
    await cleanup();
    await db.end();
});

describe('POST /auth/register', () => {
    it('cria o usuário com e-mail normalizado, conta principal e categorias padrão', async () => {
        const email = newEmail('Cadastro').toUpperCase();

        const res = await post('/auth/register')
            .send({ name: '  Pessoa E2E  ', email, password: PASSWORD, salaryDay: 5 })
            .expect(201);
        const body = res.body as AuthBody;

        expect(body.user).toMatchObject({
            name: 'Pessoa E2E',
            email: email.toLowerCase(),
            salaryDay: 5,
            avatarUrl: null,
            onboardedAt: null, // conta nova: o app abre o onboarding
            hasPassword: true,
        });
        expect(body.user).not.toHaveProperty('passwordHash');
        expect(typeof body.accessToken).toBe('string');
        expect(typeof body.refreshToken).toBe('string');

        const accounts = await db.query<{ name: string; type: string }>(
            'SELECT name, type FROM accounts WHERE user_id = $1',
            [body.user.id],
        );
        expect(accounts.rows).toEqual([{ name: 'Conta principal', type: 'CHECKING' }]);

        const categories = await db.query<{ total: string }>(
            'SELECT count(*) AS total FROM categories WHERE user_id = $1',
            [body.user.id],
        );
        expect(Number(categories.rows[0].total)).toBeGreaterThan(0);
    });

    it('recusa e-mail já cadastrado, sem diferenciar maiúsculas', async () => {
        const { email } = await registerUser();

        await post('/auth/register')
            .send({ name: 'Outra Pessoa', email: email.toUpperCase(), password: PASSWORD })
            .expect(409);
    });

    it.each([
        ['e-mail inválido', { email: 'nao-e-email' }],
        ['senha curta', { password: 'curta' }],
        ['dia de salário fora de 1–28', { salaryDay: 31 }],
        ['campo não permitido', { isAdmin: true }],
        ['nome ausente', { name: undefined }],
    ])('recusa cadastro com %s (400)', async (_caso, override) => {
        await post('/auth/register')
            .send({ name: 'Pessoa E2E', email: newEmail(), password: PASSWORD, ...override })
            .expect(400);
    });
});

describe('POST /auth/login', () => {
    it('entra com e-mail e senha, aceitando maiúsculas no e-mail', async () => {
        const { email, body: registered } = await registerUser();

        const res = await login(email.toUpperCase()).expect(200);
        const body = res.body as AuthBody;

        expect(body.user.id).toBe(registered.user.id);
        expect(body.refreshToken).not.toBe(registered.refreshToken);
    });

    it('responde igual para senha errada e e-mail desconhecido', async () => {
        const { email } = await registerUser();

        const wrongPassword = await login(email, 'SenhaErrada999').expect(401);
        const unknownEmail = await login(newEmail('ninguem')).expect(401);

        expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
    });

    it('aceita dois logins ao mesmo tempo, cada um com sua sessão', async () => {
        const { email } = await registerUser();

        const [first, second] = await Promise.all([login(email), login(email)]);

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect((first.body as AuthBody).refreshToken).not.toBe(
            (second.body as AuthBody).refreshToken,
        );
    });
});

describe('GET /auth/me', () => {
    it('devolve o usuário do access token', async () => {
        const { body } = await registerUser({ salaryDay: 10 });

        const res = await get('/auth/me')
            .set('Authorization', bearer(body.accessToken))
            .expect(200);

        expect(res.body).toMatchObject({
            id: body.user.id,
            email: body.user.email,
            salaryDay: 10,
            hasPassword: true,
        });
        expect(res.body).not.toHaveProperty('passwordHash');
    });

    it('recusa sem token, com token inválido e com o refresh token', async () => {
        const { body } = await registerUser();

        await get('/auth/me').expect(401);
        await get('/auth/me').set('Authorization', bearer('token.invalido.aqui')).expect(401);
        await get('/auth/me').set('Authorization', bearer(body.refreshToken)).expect(401);
    });
});

describe('POST /auth/me/onboarding', () => {
    it('marca o onboarding como concluído, e repetir mantém a primeira data', async () => {
        const { body } = await registerUser();

        const first = await post('/auth/me/onboarding').set('Authorization', bearer(body.accessToken)).expect(200);
        const done = (first.body as PublicUser).onboardedAt;
        expect(typeof done).toBe('string');

        const again = await post('/auth/me/onboarding').set('Authorization', bearer(body.accessToken)).expect(200);
        expect((again.body as PublicUser).onboardedAt).toBe(done);

        const me = await get('/auth/me').set('Authorization', bearer(body.accessToken)).expect(200);
        expect((me.body as PublicUser).onboardedAt).toBe(done);
    });

    it('exige login', async () => {
        await post('/auth/me/onboarding').expect(401);
    });
});

describe('POST /auth/refresh', () => {
    it('troca o par de tokens e invalida o refresh antigo', async () => {
        const { body } = await registerUser();

        const res = await post('/auth/refresh')
            .set('Authorization', bearer(body.refreshToken))
            .expect(200);
        const renewed = res.body as Omit<AuthBody, 'user'>;

        expect(renewed.refreshToken).not.toBe(body.refreshToken);

        await post('/auth/refresh').set('Authorization', bearer(body.refreshToken)).expect(401);
        await get('/auth/me').set('Authorization', bearer(renewed.accessToken)).expect(200);
        await post('/auth/refresh').set('Authorization', bearer(renewed.refreshToken)).expect(200);
    });

    it('não aceita o access token no lugar do refresh', async () => {
        const { body } = await registerUser();

        await post('/auth/refresh').set('Authorization', bearer(body.accessToken)).expect(401);
    });

    it('duas renovações ao mesmo tempo com o mesmo token: só uma ganha sessão', async () => {
        const { body } = await registerUser();

        const results = await Promise.all([
            post('/auth/refresh').set('Authorization', bearer(body.refreshToken)),
            post('/auth/refresh').set('Authorization', bearer(body.refreshToken)),
        ]);

        expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 401]);
    });

    it('token antigo reusado depois da troca encerra a sessão inteira', async () => {
        const { body } = await registerUser();
        const renewed = (
            await post('/auth/refresh').set('Authorization', bearer(body.refreshToken)).expect(200)
        ).body as Omit<AuthBody, 'user'>;

        // Simula alguém que guardou o token antigo e só o usa minutos depois
        await db.query(
            "UPDATE refresh_tokens SET used_at = (now() at time zone 'utc') - interval '5 minutes' WHERE token_hash = $1",
            [sha256(body.refreshToken)],
        );

        await post('/auth/refresh').set('Authorization', bearer(body.refreshToken)).expect(401);
        // O token novo, da mesma sessão, também deixou de valer
        await post('/auth/refresh').set('Authorization', bearer(renewed.refreshToken)).expect(401);
    });
});

describe('POST /auth/logout', () => {
    it('encerra todas as sessões do usuário', async () => {
        const { email, body: firstSession } = await registerUser();
        const secondSession = (await login(email).expect(200)).body as AuthBody;

        await post('/auth/logout')
            .set('Authorization', bearer(secondSession.accessToken))
            .expect(200);

        await post('/auth/refresh').set('Authorization', bearer(firstSession.refreshToken)).expect(401);
        await post('/auth/refresh').set('Authorization', bearer(secondSession.refreshToken)).expect(401);
    });

    it('exige access token', async () => {
        await post('/auth/logout').expect(401);
    });
});

describe('Esqueci e redefinir senha', () => {
    it('responde igual com ou sem conta e só grava token para quem existe', async () => {
        const { email, body } = await registerUser();

        const existing = await post('/auth/forgot-password').send({ email }).expect(200);
        const unknown = await post('/auth/forgot-password')
            .send({ email: newEmail('ninguem') })
            .expect(200);

        expect(existing.body).toEqual(unknown.body);

        const tokens = await db.query<{ total: string }>(
            'SELECT count(*) AS total FROM password_reset_tokens WHERE user_id = $1',
            [body.user.id],
        );
        expect(Number(tokens.rows[0].total)).toBe(1);
    });

    it('redefine a senha uma única vez e encerra as sessões abertas', async () => {
        const { email, body } = await registerUser();
        const token = await createResetToken(body.user.id);

        await post('/auth/reset-password').send({ token, password: NEW_PASSWORD }).expect(200);

        await login(email, PASSWORD).expect(401);
        await login(email, NEW_PASSWORD).expect(200);
        await post('/auth/refresh').set('Authorization', bearer(body.refreshToken)).expect(401);

        await post('/auth/reset-password')
            .send({ token, password: 'MaisUmaSenha789' })
            .expect(400);
    });

    it('recusa token expirado ou inexistente', async () => {
        const { body } = await registerUser();
        const expired = await createResetToken(body.user.id, true);

        await post('/auth/reset-password').send({ token: expired, password: NEW_PASSWORD }).expect(400);
        await post('/auth/reset-password')
            .send({ token: randomBytes(32).toString('hex'), password: NEW_PASSWORD })
            .expect(400);
    });
});

describe('Login obrigatório por padrão', () => {
    // X3 do code review: o JwtGuard é global; só o que tem @Public() abre sem token
    const PROTECTED = [
        '/accounts',
        '/auth/me',
        '/budgets',
        '/budgets/suggestions',
        '/cards',
        '/categories',
        '/debts',
        '/forecast',
        '/goals',
        '/goals/suggestions/emergency',
        '/overview',
        '/recurrences',
        '/transactions',
        '/transactions/summary',
    ];

    it.each(PROTECTED)('GET %s sem token dá 401', async (path) => {
        await get(path).expect(401);
    });

    it('as mesmas rotas respondem com token', async () => {
        const { body } = await registerUser();
        for (const path of PROTECTED) {
            const res = await get(path).set('Authorization', bearer(body.accessToken));
            expect([path, res.status]).toEqual([path, 200]);
        }
    });

    it('health continua aberto', async () => {
        await get('/health').expect(200);
    });
});

describe('Limite de requisições', () => {
    it('bloqueia o 6º cadastro do mesmo IP no mesmo minuto', async () => {
        // O guard roda antes da validação, então pedidos inválidos também contam
        for (let i = 0; i < 5; i++) {
            await post('/auth/register').send({}).expect(400);
        }
        await post('/auth/register').send({}).expect(429);
    });
});