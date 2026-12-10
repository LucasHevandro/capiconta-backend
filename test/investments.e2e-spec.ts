import { Pool } from 'pg';
import request from 'supertest';
import { loadE2eEnv } from './e2e-env';

/**
 * Investimentos: cadastrar com a primeira compra/aplicação, comprar e vender,
 * a transferência para a conta "Investimentos", as travas de quantidade e o desfazer.
 */

const env = loadE2eEnv();
const API = '/api/v1';
const DOMAIN = 'e2e-invest.capiconta.test';

let db: Pool;
let seq = 0;

interface Session {
    ip: string;
    token: string;
    accountId: string; // "Conta principal" criada no cadastro
}

const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, s: Session) =>
    request(env.baseUrl)[method](API + path).set('X-Forwarded-For', s.ip).set('Authorization', `Bearer ${s.token}`);

async function newSession(): Promise<Session> {
    seq += 1;
    const ip = `10.89.${Math.floor(seq / 250)}.${(seq % 250) + 1}`;
    const res = await request(env.baseUrl)
        .post(`${API}/auth/register`)
        .set('X-Forwarded-For', ip)
        .send({ name: 'Invest E2E', email: `inv.${Date.now()}.${seq}@${DOMAIN}`, password: 'SenhaForte123' })
        .expect(201);
    const s = { ip, token: res.body.accessToken as string, accountId: '' };
    const accounts = await call('get', '/accounts', s).expect(200);
    s.accountId = accounts.body[0].id;
    return s;
}

const balances = async (s: Session) => {
    const res = await call('get', '/accounts', s).expect(200);
    return Object.fromEntries(res.body.map((a: { type: string; balance: string }) => [a.type, a.balance]));
};

async function cleanup() {
    await db.query('DELETE FROM transactions WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)', [`%@${DOMAIN}`]);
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

describe('Ações', () => {
    it('compra, compra de novo, vende: preço médio, transferências e saldos', async () => {
        const s = await newSession();

        const created = await call('post', '/investments', s)
            .send({ kind: 'STOCK', name: 'Itaúsa', ticker: 'itsa4', accountId: s.accountId, date: '2026-03-15', quantity: 200, price: 8.9 })
            .expect(201);
        const id = created.body.id;
        expect(created.body).toMatchObject({ ticker: 'ITSA4', position: { quantity: '200', invested: '1780.00' } });

        await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'BUY', accountId: s.accountId, date: '2026-07-10', quantity: 200, price: 9.72 })
            .expect(201);

        const sold = await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'SELL', accountId: s.accountId, date: '2026-12-09', quantity: 100, price: 10.45, fees: 2 })
            .expect(201);
        // value e gain dependem da cotação (brapi); aqui só o que vem das operações
        expect(sold.body.position).toMatchObject({
            quantity: '300',
            averagePrice: '9.310000',
            invested: '2793.00',
            realized: '112.00',
        });
        expect(sold.body.fixedIncome).toBeNull();
        expect(sold.body.operations).toHaveLength(3);
        expect(sold.body.operations[0]).toMatchObject({ kind: 'SELL', amount: '1043.00', account: { id: s.accountId } });

        // Compras 1780 + 1944 saíram; a venda devolveu 1043
        expect(await balances(s)).toEqual({ CHECKING: '-2681.00', INVESTMENT: '2681.00' });

        // As transferências não podem ser mexidas em Lançamentos
        const list = await call('get', '/transactions?month=2026-12', s).expect(200);
        const transfer = list.body.items.find((t: { description: string }) => t.description === 'Venda: ITSA4');
        expect(transfer).toMatchObject({ type: 'TRANSFER', isInvestment: true });
        await call('delete', `/transactions/${transfer.id}`, s).expect(409);
    });

    it('não vende mais do que tem, nem deixa desfazer a compra que sustenta uma venda', async () => {
        const s = await newSession();
        const created = await call('post', '/investments', s)
            .send({ kind: 'REIT', name: 'MXRF11', ticker: 'MXRF11', accountId: s.accountId, date: '2026-01-10', quantity: 10, price: 10 })
            .expect(201);
        const id = created.body.id;
        const buyId = created.body.operations[0].id;

        const tooMuch = await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'SELL', accountId: s.accountId, date: '2026-02-10', quantity: 11, price: 10 })
            .expect(400);
        expect(tooMuch.body.message).toContain('você tinha 10 cotas');

        // Venda antes da compra também não
        await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'SELL', accountId: s.accountId, date: '2026-01-01', quantity: 1, price: 10 })
            .expect(400);

        await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'SELL', accountId: s.accountId, date: '2026-02-10', quantity: 10, price: 11 })
            .expect(201);
        await call('delete', `/investments/${id}/operations/${buyId}`, s).expect(409);
    });

    it('recusa código repetido e conta de investimentos como origem', async () => {
        const s = await newSession();
        const body = { kind: 'ETF', name: 'IVVB11', ticker: 'IVVB11', accountId: s.accountId, quantity: 1, price: 345 };
        await call('post', '/investments', s).send(body).expect(201);
        await call('post', '/investments', s).send(body).expect(409);

        const accounts = await call('get', '/accounts', s).expect(200);
        const investmentAccount = accounts.body.find((a: { type: string }) => a.type === 'INVESTMENT');
        await call('post', '/investments', s)
            .send({ ...body, ticker: 'BOVA11', accountId: investmentAccount.id })
            .expect(400);
        await call('patch', `/accounts/${investmentAccount.id}`, s).send({ initialBalance: 100 }).expect(400);
    });
});

describe('Proventos e resumo', () => {
    it('registra provento como receita, soma no ativo e no resumo, e desfaz', async () => {
        const s = await newSession();
        const today = new Date().toISOString().slice(0, 10);
        const fii = await call('post', '/investments', s)
            .send({ kind: 'REIT', name: 'MXRF11', ticker: 'MXRF11', accountId: s.accountId, date: '2026-01-10', quantity: 650, price: 10 })
            .expect(201);
        const id = fii.body.id;

        // FII paga rendimento, não dividendo
        await call('post', `/investments/${id}/incomes`, s)
            .send({ kind: 'DIVIDEND', amount: 65, accountId: s.accountId })
            .expect(400);

        const withIncome = await call('post', `/investments/${id}/incomes`, s)
            .send({ kind: 'REIT_INCOME', amount: 65, date: today, accountId: s.accountId })
            .expect(201);
        expect(withIncome.body.position.incomes).toBe('65.00');
        expect(withIncome.body.incomes).toEqual([
            expect.objectContaining({ kind: 'REIT_INCOME', amount: '65.00', date: today, account: expect.objectContaining({ id: s.accountId }) }),
        ]);

        // Virou receita na categoria Investimentos e não pode ser mexida em Lançamentos
        const list = await call('get', `/transactions?month=${today.slice(0, 7)}`, s).expect(200);
        const income = list.body.items.find((t: { description: string }) => t.description === 'Rendimento: MXRF11');
        expect(income).toMatchObject({ type: 'INCOME', amount: '65.00', isInvestment: true, category: { name: 'Investimentos' } });
        await call('delete', `/transactions/${income.id}`, s).expect(409);

        const summary = await call('get', '/investments/summary', s).expect(200);
        expect(summary.body.invested).toBe('6500.00');
        expect(summary.body.allocation).toEqual([expect.objectContaining({ kind: 'REIT', percent: 100 })]);
        expect(summary.body.incomes.total12Months).toBe('65.00');
        expect(summary.body.incomes.byMonth).toHaveLength(12);
        expect(summary.body.incomes.thisMonth).toEqual([
            expect.objectContaining({ amount: '65.00', investment: expect.objectContaining({ ticker: 'MXRF11' }) }),
        ]);

        const undone = await call('delete', `/investments/${id}/incomes/${withIncome.body.incomes[0].id}`, s).expect(200);
        expect(undone.body.position.incomes).toBe('0.00');

        // Renda fixa não paga provento
        const cdb = await call('post', '/investments', s)
            .send({ kind: 'FIXED_INCOME', name: 'CDB', indexer: 'CDI', rate: 100, accountId: s.accountId, amount: 100 })
            .expect(201);
        await call('post', `/investments/${cdb.body.id}/incomes`, s)
            .send({ kind: 'DIVIDEND', amount: 1, accountId: s.accountId })
            .expect(400);
    });
});

describe('Rentabilidade', () => {
    it('sem fotos ainda: gráfico vazio; período inválido é recusado', async () => {
        const s = await newSession();
        const res = await call('get', '/investments/performance', s).expect(200);
        expect(res.body).toEqual({
            since: null,
            points: [],
            portfolioReturn: null,
            cdiReturn: null,
            percentOfCdi: null,
            month: null,
        });
        await call('get', '/investments/performance?period=6M', s).expect(200);
        await call('get', '/investments/performance?period=2Y', s).expect(400);
    });
});

describe('Busca de código', () => {
    it('valida o formato antes de consultar; PETR4 funciona até sem token da brapi', async () => {
        const s = await newSession();
        await call('get', '/investments/lookup?kind=STOCK&code=PETR', s).expect(400);
        await call('get', '/investments/lookup?kind=FIXED_INCOME&code=X', s).expect(400);

        const res = await call('get', '/investments/lookup?kind=STOCK&code=petr4', s);
        expect([200, 503]).toContain(res.status); // 503 se a brapi estiver fora
        if (res.status === 200) expect(res.body).toMatchObject({ symbol: 'PETR4', price: expect.any(String) });

        const coins = await call('get', '/investments/coins', s).expect(200);
        expect(coins.body[0]).toEqual({ id: 'bitcoin', name: 'Bitcoin', symbol: 'BTC' });
    });
});

describe('Renda fixa', () => {
    it('aplica, resgata e exclui devolvendo o dinheiro', async () => {
        const s = await newSession();

        await call('post', '/investments', s)
            .send({ kind: 'FIXED_INCOME', name: 'CDB', accountId: s.accountId, amount: 1000 })
            .expect(400); // sem indexador e taxa

        const created = await call('post', '/investments', s)
            .send({
                kind: 'FIXED_INCOME',
                name: 'CDB Banco Inter',
                issuer: 'Banco Inter',
                indexer: 'CDI',
                rate: 110,
                maturityDate: '2028-02-10',
                accountId: s.accountId,
                date: '2026-02-10',
                amount: 5000,
            })
            .expect(201);
        const id = created.body.id;
        expect(created.body).toMatchObject({
            ticker: null,
            indexer: 'CDI',
            rate: '110',
            maturityDate: '2028-02-10',
            position: { invested: '5000.00', quantity: null },
            operations: [{ kind: 'BUY', amount: '5000.00' }],
        });

        // Valor atualizado pelo CDI (depende do Banco Central ter respondido): bruto ≥ aplicado
        const detail = await call('get', `/investments/${id}`, s).expect(200);
        expect(detail.body.fixedIncome).toMatchObject({ irRate: expect.any(Number) });
        expect(Number(detail.body.fixedIncome.gross)).toBeGreaterThanOrEqual(5000);
        expect(Number(detail.body.fixedIncome.net)).toBeLessThanOrEqual(Number(detail.body.fixedIncome.gross));
        expect(detail.body.position.value).toBe(detail.body.fixedIncome.gross);

        // Resgate maior que o disponível
        const tooMuch = await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'SELL', accountId: s.accountId, date: '2026-12-01', amount: 50000 })
            .expect(400);
        expect(tooMuch.body.message).toContain('disponível para resgate');

        await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'SELL', accountId: s.accountId, date: '2026-12-01', amount: 1200 })
            .expect(201);
        expect(await balances(s)).toEqual({ CHECKING: '-3800.00', INVESTMENT: '3800.00' });

        // A aplicação sustenta o resgate: não dá para desfazer antes dele
        await call('delete', `/investments/${id}/operations/${created.body.operations[0].id}`, s).expect(409);

        // Quantidade e preço não valem na renda fixa; indexador não vale na bolsa
        await call('post', `/investments/${id}/operations`, s)
            .send({ kind: 'BUY', accountId: s.accountId, quantity: 1, price: 10 })
            .expect(400);

        await call('delete', `/investments/${id}`, s).expect(204);
        expect(await balances(s)).toEqual({ CHECKING: '0.00', INVESTMENT: '0.00' });
        await call('get', `/investments/${id}`, s).expect(404);
    });

    it('liga a uma meta e solta com null', async () => {
        const s = await newSession();
        const goal = await call('post', '/goals', s).send({ name: 'Reserva', targetAmount: 10000 }).expect(201);
        const created = await call('post', '/investments', s)
            .send({ kind: 'FIXED_INCOME', name: 'LCI', indexer: 'CDI', rate: 95, taxExempt: true, goalId: goal.body.id, accountId: s.accountId, amount: 300 })
            .expect(201);
        expect(created.body).toMatchObject({ taxExempt: true, goal: { id: goal.body.id, name: 'Reserva' } });

        // A posição inteira conta no guardado da meta (aplicado + rendimento)
        const withInvestment = await call('get', `/goals/${goal.body.id}`, s).expect(200);
        expect(Number(withInvestment.body.saved)).toBeGreaterThanOrEqual(300);
        expect(withInvestment.body.investedValue).toBe(withInvestment.body.saved);
        expect(withInvestment.body.investments).toEqual([
            expect.objectContaining({ id: created.body.id, name: 'LCI', kind: 'FIXED_INCOME' }),
        ]);

        const updated = await call('patch', `/investments/${created.body.id}`, s).send({ goalId: null }).expect(200);
        expect(updated.body.goal).toBeNull();
        const without = await call('get', `/goals/${goal.body.id}`, s).expect(200);
        expect(without.body).toMatchObject({ saved: '0.00', investedValue: '0.00', investments: [] });
        await call('patch', `/investments/${created.body.id}`, s).send({ ticker: 'X' }).expect(400);
    });
});