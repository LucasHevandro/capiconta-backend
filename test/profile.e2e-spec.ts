import { createHash, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import request from 'supertest';
import { loadE2eEnv } from './e2e-env';

/**
 * Dados da conta: nome e dia do salário, troca de senha, troca de e-mail com link,
 * sair dos outros aparelhos e excluir a conta (com lançamentos e contas fixas).
 */

const env = loadE2eEnv();
const API = '/api/v1';
const DOMAIN = 'e2e-perfil.capiconta.test';
const PASSWORD = 'SenhaForte123';

let db: Pool;
let ipSeq = 0;
let emailSeq = 0;

interface Tokens {
    accessToken: string;
    refreshToken: string;
}

interface Session extends Tokens {
    id: string;
    email: string;
    ip: string;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const newEmail = (prefix = 'perfil') => `${prefix}.${Date.now()}.${++emailSeq}@${DOMAIN}`;

const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, ip: string, token?: string) => {
    const req = request(env.baseUrl)[method](API + path).set('X-Forwarded-For', ip);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

async function newSession(): Promise<Session> {
    ipSeq += 1;
    const ip = `10.88.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
    const email = newEmail();
    const res = await call('post', '/auth/register', ip).send({ name: 'Perfil E2E', email, password: PASSWORD }).expect(201);
    return { id: res.body.user.id, email, ip, accessToken: res.body.accessToken, refreshToken: res.body.refreshToken };
}

const login = (s: Session, email = s.email, password = PASSWORD) =>
    call('post', '/auth/login', s.ip).send({ email, password });

async function cleanup() {
    await db.query('DELETE FROM transactions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)', [`%@${DOMAIN}`]);
    await db.query('DELETE FROM recurrences WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)', [`%@${DOMAIN}`]);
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

describe('PATCH /auth/me', () => {
    it('atualiza nome e dia do salário, e apaga o dia com null', async () => {
        const s = await newSession();

        const res = await call('patch', '/auth/me', s.ip, s.accessToken).send({ name: '  Novo Nome  ', salaryDay: 10 }).expect(200);
        expect(res.body).toMatchObject({ name: 'Novo Nome', salaryDay: 10 });

        const cleared = await call('patch', '/auth/me', s.ip, s.accessToken).send({ salaryDay: null }).expect(200);
        expect(cleared.body).toMatchObject({ name: 'Novo Nome', salaryDay: null });

        await call('patch', '/auth/me', s.ip, s.accessToken).send({ salaryDay: 31 }).expect(400);
        await call('patch', '/auth/me', s.ip, s.accessToken).send({ email: 'outro@x.com' }).expect(400);
    });
});

describe('POST /auth/me/password', () => {
    it('confere a senha atual, encerra as outras sessões e devolve tokens novos', async () => {
        const s = await newSession();
        const other = (await login(s).expect(200)).body as Tokens;

        await call('post', '/auth/me/password', s.ip, s.accessToken)
            .send({ currentPassword: 'SenhaErrada1', newPassword: 'OutraSenha456' })
            .expect(403);

        const res = await call('post', '/auth/me/password', s.ip, s.accessToken)
            .send({ currentPassword: PASSWORD, newPassword: 'OutraSenha456' })
            .expect(200);
        const fresh = res.body as Tokens;
        expect(typeof fresh.refreshToken).toBe('string');

        // O outro aparelho saiu; este segue com os tokens novos
        await call('post', '/auth/refresh', s.ip, other.refreshToken).expect(401);
        await call('post', '/auth/refresh', s.ip, fresh.refreshToken).expect(200);

        await login(s).expect(401);
        await login(s, s.email, 'OutraSenha456').expect(200);
    });
});

describe('Troca de e-mail', () => {
    /** O e-mail não sai nos testes: grava um token conhecido no lugar do que foi gerado. */
    async function knownToken(userId: string) {
        const token = randomBytes(32).toString('hex');
        await db.query('UPDATE email_change_tokens SET token_hash = $1 WHERE user_id = $2', [sha256(token), userId]);
        return token;
    }

    it('só muda depois do link, e então é preciso entrar com o novo', async () => {
        const s = await newSession();
        const target = newEmail('novo');

        await call('post', '/auth/me/email', s.ip, s.accessToken).send({ newEmail: target, password: 'Errada123' }).expect(403);
        await call('post', '/auth/me/email', s.ip, s.accessToken).send({ newEmail: target, password: PASSWORD }).expect(200);

        // Ainda não mudou
        await login(s).expect(200);

        const token = await knownToken(s.id);
        await call('post', '/auth/confirm-email', s.ip).send({ token }).expect(200);
        // O link é de uso único
        await call('post', '/auth/confirm-email', s.ip).send({ token }).expect(400);

        await login(s).expect(401);
        await login(s, target).expect(200);
        await call('post', '/auth/refresh', s.ip, s.refreshToken).expect(401);
    });

    it('recusa o e-mail de outra conta', async () => {
        const s = await newSession();
        const other = await newSession();

        await call('post', '/auth/me/email', s.ip, s.accessToken)
            .send({ newEmail: other.email, password: PASSWORD })
            .expect(409);
    });
});

describe('POST /auth/me/sessions/revoke-others', () => {
    it('encerra os outros aparelhos e mantém este', async () => {
        const s = await newSession();
        const other = (await login(s).expect(200)).body as Tokens;

        const res = await call('post', '/auth/me/sessions/revoke-others', s.ip, s.accessToken)
            .send({ refreshToken: s.refreshToken })
            .expect(200);
        expect(res.body.revoked).toBeGreaterThanOrEqual(1);

        await call('post', '/auth/refresh', s.ip, other.refreshToken).expect(401);
        await call('post', '/auth/refresh', s.ip, s.refreshToken).expect(200);
    });

    it('não aceita o refresh token de outra pessoa', async () => {
        const s = await newSession();
        const other = await newSession();

        await call('post', '/auth/me/sessions/revoke-others', s.ip, s.accessToken)
            .send({ refreshToken: other.refreshToken })
            .expect(400);
        await call('post', '/auth/refresh', other.ip, other.refreshToken).expect(200);
    });
});

describe('DELETE /auth/me', () => {
    it('com a senha, apaga a conta e todos os dados (lançamentos e contas fixas inclusive)', async () => {
        const s = await newSession();
        const accounts = await call('get', '/accounts', s.ip, s.accessToken).expect(200);
        const categories = await call('get', '/categories?kind=EXPENSE', s.ip, s.accessToken).expect(200);
        const accountId = accounts.body[0].id as string;
        const categoryId = categories.body[0].id as string;

        await call('post', '/transactions', s.ip, s.accessToken)
            .send({ type: 'EXPENSE', amount: 50, description: 'Mercado', date: '2026-12-05', accountId, categoryId })
            .expect(201);
        await call('post', '/recurrences', s.ip, s.accessToken)
            .send({ type: 'EXPENSE', description: 'Internet', amount: 120, dayOfMonth: 20, accountId, categoryId })
            .expect(201);

        await call('delete', '/auth/me', s.ip, s.accessToken).send({ password: 'Errada123' }).expect(403);
        await call('delete', '/auth/me', s.ip, s.accessToken).send({ password: PASSWORD }).expect(204);

        const left = await db.query('SELECT count(*) AS total FROM users WHERE id = $1', [s.id]);
        expect(Number(left.rows[0].total)).toBe(0);
        const tx = await db.query('SELECT count(*) AS total FROM transactions WHERE user_id = $1', [s.id]);
        expect(Number(tx.rows[0].total)).toBe(0);

        await login(s).expect(401);
        await call('get', '/auth/me', s.ip, s.accessToken).expect(401);
    });
});