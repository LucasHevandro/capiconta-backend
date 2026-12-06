import { Pool } from 'pg';
import request from 'supertest';
import { loadE2eEnv } from './e2e-env';

/**
 * R1 do code review: pagamentos enviados ao mesmo tempo (duplo clique, rede lenta)
 * não podem ser calculados duas vezes a partir do mesmo saldo.
 *
 * Os envios simultâneos nem sempre se sobrepõem de fato, então os testes não
 * exigem um 409. Eles conferem o que nunca pode acontecer: o saldo e os
 * pagamentos gravados precisam bater com o número de respostas 201.
 */

const env = loadE2eEnv();
const API = '/api/v1';
const DOMAIN = 'e2e-pagamentos.capiconta.test';
const SIMULTANEOUS = 5;

let db: Pool;
let ipSeq = 0;

interface Session {
    token: string;
    ip: string;
    accountId: string;
    expenseCategoryId: string;
}

const auth = (s: Session) => ({ Authorization: `Bearer ${s.token}`, 'X-Forwarded-For': s.ip });

async function newSession(): Promise<Session> {
    ipSeq += 1;
    const ip = `10.88.0.${ipSeq}`;
    const res = await request(env.baseUrl)
        .post(`${API}/auth/register`)
        .set('X-Forwarded-For', ip)
        .send({ name: 'Pagamentos E2E', email: `p${Date.now()}.${ipSeq}@${DOMAIN}`, password: 'SenhaForte123' })
        .expect(201);
    const token = res.body.accessToken as string;
    const s = { token, ip, accountId: '', expenseCategoryId: '' };

    const accounts = await request(env.baseUrl).get(`${API}/accounts`).set(auth(s)).expect(200);
    const categories = await request(env.baseUrl).get(`${API}/categories?kind=EXPENSE`).set(auth(s)).expect(200);
    s.accountId = accounts.body[0].id;
    s.expenseCategoryId = categories.body[0].id;
    return s;
}

/** Dispara as requisições juntas e devolve os status. */
async function fireTogether(send: () => request.Test) {
    const responses = await Promise.all(Array.from({ length: SIMULTANEOUS }, () => send()));
    return responses.map((r) => r.status);
}

beforeAll(() => {
    db = new Pool({ connectionString: env.databaseUrl });
});

afterAll(async () => {
    await db.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
    await db.end();
});

describe('pagamento de dívida enviado várias vezes ao mesmo tempo', () => {
    it('cada pagamento aceito abate o saldo uma vez, e os outros recebem 409', async () => {
        const s = await newSession();
        const debt = await request(env.baseUrl)
            .post(`${API}/debts`)
            .set(auth(s))
            .send({
                name: 'Empréstimo E2E',
                kind: 'PERSONAL_LOAN',
                currentBalance: 1000,
                monthlyRate: 0,
                installmentAmount: 100,
                dueDay: 10,
                accountId: s.accountId,
            })
            .expect(201);

        const statuses = await fireTogether(() =>
            request(env.baseUrl).post(`${API}/debts/${debt.body.id}/payments`).set(auth(s)).send({ kind: 'REGULAR' }),
        );

        expect(statuses.every((status) => status === 201 || status === 409)).toBe(true);
        const accepted = statuses.filter((status) => status === 201).length;
        expect(accepted).toBeGreaterThanOrEqual(1);

        const after = await request(env.baseUrl).get(`${API}/debts/${debt.body.id}`).set(auth(s)).expect(200);
        expect(after.body.payments).toHaveLength(accepted);
        expect(after.body.currentBalance).toBe((1000 - 100 * accepted).toFixed(2));
        // o saldo depois de cada pagamento segue em escada, sem dois iguais
        const balances = after.body.payments.map((p: { balanceAfter: string }) => p.balanceAfter);
        expect(new Set(balances).size).toBe(accepted);
    });
});

describe('pagamento de fatura enviado várias vezes ao mesmo tempo', () => {
    it('a fatura é paga uma vez só, sem pagar a mais', async () => {
        const s = await newSession();
        const card = await request(env.baseUrl)
            .post(`${API}/cards`)
            .set(auth(s))
            .send({ name: 'Cartão E2E', creditLimit: 5000, closingDay: 3, dueDay: 10, paymentAccountId: s.accountId })
            .expect(201);
        const purchase = await request(env.baseUrl)
            .post(`${API}/transactions`)
            .set(auth(s))
            .send({
                type: 'EXPENSE',
                amount: 300,
                description: 'Compra E2E',
                date: '2026-11-20',
                accountId: card.body.id,
                categoryId: s.expenseCategoryId,
            })
            .expect(201);
        const month = purchase.body.invoiceMonth as string;

        // Sem valor no corpo: cada envio tenta pagar o restante inteiro
        const statuses = await fireTogether(() =>
            request(env.baseUrl).post(`${API}/cards/${card.body.id}/invoices/${month}/pay`).set(auth(s)).send({}),
        );

        expect(statuses.filter((status) => status === 201)).toHaveLength(1);
        expect(statuses.filter((status) => status === 409)).toHaveLength(SIMULTANEOUS - 1);

        const invoice = await request(env.baseUrl)
            .get(`${API}/cards/${card.body.id}/invoices/${month}`)
            .set(auth(s))
            .expect(200);
        expect(invoice.body.paid).toBe('300.00');
        expect(invoice.body.remaining).toBe('0.00');
        expect(invoice.body.payments).toHaveLength(1);
    });
});