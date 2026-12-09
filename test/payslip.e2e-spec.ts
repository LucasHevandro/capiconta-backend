import { Pool } from 'pg';
import request from 'supertest';
import { loadE2eEnv } from './e2e-env';

/**
 * Salário com holerite, de ponta a ponta: cadastrar a composição, receber o mês
 * (o lançamento é o líquido e o consignado paga a parcela da dívida), e desfazer.
 */

const env = loadE2eEnv();
const API = '/api/v1';
const DOMAIN = 'e2e-holerite.capiconta.test';
const MONTH = '2026-12';

let db: Pool;
let ipSeq = 0;

interface Session {
    token: string;
    ip: string;
    accountId: string;
    incomeCategoryId: string;
}

const auth = (s: Session) => ({ Authorization: `Bearer ${s.token}`, 'X-Forwarded-For': s.ip });
const api = (s: Session) => ({
    get: (path: string) => request(env.baseUrl).get(API + path).set(auth(s)),
    post: (path: string) => request(env.baseUrl).post(API + path).set(auth(s)),
    patch: (path: string) => request(env.baseUrl).patch(API + path).set(auth(s)),
    del: (path: string) => request(env.baseUrl).delete(API + path).set(auth(s)),
});

async function newSession(): Promise<Session> {
    ipSeq += 1;
    const ip = `10.99.0.${ipSeq}`;
    const res = await request(env.baseUrl)
        .post(`${API}/auth/register`)
        .set('X-Forwarded-For', ip)
        .send({ name: 'Holerite E2E', email: `h${Date.now()}.${ipSeq}@${DOMAIN}`, password: 'SenhaForte123' })
        .expect(201);
    const s = { token: res.body.accessToken as string, ip, accountId: '', incomeCategoryId: '' };

    const accounts = await api(s).get('/accounts').expect(200);
    const categories = await api(s).get('/categories?kind=INCOME').expect(200);
    s.accountId = accounts.body[0].id;
    s.incomeCategoryId = categories.body[0].id;
    return s;
}

async function newConsignado(s: Session, dueDay = 5) {
    const res = await api(s)
        .post('/debts')
        .send({
            name: 'Consignado E2E',
            kind: 'PAYROLL_LOAN',
            currentBalance: 10000,
            monthlyRate: 1,
            installmentAmount: 380,
            dueDay,
            totalInstallments: 36,
            remainingInstallments: 29,
            accountId: s.accountId,
        })
        .expect(201);
    return res.body.id as string;
}

async function newSalary(s: Session, debtId: string) {
    const res = await api(s)
        .post('/recurrences')
        .send({
            type: 'INCOME',
            kind: 'PAYSLIP',
            description: 'Salário',
            dayOfMonth: 5,
            startDate: `${MONTH}-01`,
            accountId: s.accountId,
            categoryId: s.incomeCategoryId,
            items: [
                { kind: 'EARNING', mode: 'FIXED', name: 'Salário base', amount: 6000 },
                { kind: 'EARNING', mode: 'VARIABLE', name: 'Horas extras' },
                { kind: 'DEDUCTION', mode: 'VARIABLE', name: 'INSS', amount: 641.51 },
                { kind: 'DEDUCTION', mode: 'PERCENT', name: 'Vale-transporte', percent: 6 },
                { kind: 'DEDUCTION', mode: 'FIXED', name: 'Consignado', amount: 380, debtId },
            ],
        })
        .expect(201);
    return res.body;
}

beforeAll(() => {
    db = new Pool({ connectionString: env.databaseUrl });
});

afterAll(async () => {
    await db.query('DELETE FROM users WHERE email LIKE $1', [`%@${DOMAIN}`]);
    await db.end();
});

describe('salário com holerite', () => {
    it('cadastra com o líquido esperado calculado pelos itens', async () => {
        const s = await newSession();
        const debtId = await newConsignado(s);

        const salary = await newSalary(s, debtId);

        expect(salary.kind).toBe('PAYSLIP');
        expect(salary.amount).toBe('4618.49'); // 6000 − 641,51 − 360 − 380
        expect(salary.items).toHaveLength(5);
        expect(salary.items[3]).toMatchObject({ mode: 'PERCENT', percent: 6, suggested: '360.00' });
        expect(salary.items[4].debt).toMatchObject({ id: debtId, name: 'Consignado E2E' });
    });

    it('recusa composição inválida e dívida já descontada em outro holerite', async () => {
        const s = await newSession();
        const debtId = await newConsignado(s);

        const noEarning = await api(s)
            .post('/recurrences')
            .send({
                type: 'INCOME',
                kind: 'PAYSLIP',
                description: 'Sem provento',
                dayOfMonth: 5,
                accountId: s.accountId,
                categoryId: s.incomeCategoryId,
                items: [{ kind: 'DEDUCTION', mode: 'FIXED', name: 'INSS', amount: 100 }],
            })
            .expect(400);
        expect(noEarning.body.message).toContain('pelo menos um provento');

        await newSalary(s, debtId);
        const twice = await api(s)
            .post('/recurrences')
            .send({
                type: 'INCOME',
                kind: 'PAYSLIP',
                description: 'Outro emprego',
                dayOfMonth: 10,
                accountId: s.accountId,
                categoryId: s.incomeCategoryId,
                items: [
                    { kind: 'EARNING', mode: 'FIXED', name: 'Salário', amount: 2000 },
                    { kind: 'DEDUCTION', mode: 'FIXED', name: 'Consignado', amount: 380, debtId },
                ],
            })
            .expect(400);
        expect(twice.body.message).toContain('já é descontada no holerite "Salário"');
    });

    it('receber: lançamento com o líquido, holerite gravado e parcela paga na dívida', async () => {
        const s = await newSession();
        const debtId = await newConsignado(s);
        const salary = await newSalary(s, debtId);
        const [, extra, inss] = salary.items as { id: string }[];

        const paid = await api(s)
            .post(`/recurrences/${salary.id}/pay`)
            .send({
                month: MONTH,
                date: `${MONTH}-05`,
                lines: [
                    { itemId: extra.id, amount: 312.5 },
                    { itemId: inss.id, amount: 685.26 },
                ],
            })
            .expect(201);

        const transaction = paid.body.occurrence.transaction;
        // bruto 6.312,50 − (685,26 + 360 + 380)
        expect(transaction.amount).toBe('4887.24');
        expect(transaction.payslip).toMatchObject({ gross: '6312.50', deductions: '1425.26', net: '4887.24' });
        expect(transaction.payslip.lines.find((l: { name: string }) => l.name === 'Consignado').paysDebt).toBe(true);

        const debt = await api(s).get(`/debts/${debtId}`).expect(200);
        expect(debt.body.payments).toHaveLength(1);
        expect(debt.body.payments[0]).toMatchObject({ kind: 'PAYROLL', amount: '380.00', transactionId: null });
        // juros de 1% sobre 10.000 = 100; abate 280
        expect(debt.body.currentBalance).toBe('9720.00');
        expect(debt.body.remainingInstallments).toBe(28);

        // O lançamento do líquido só muda pela conta fixa
        const blocked = await api(s).del(`/transactions/${transaction.id}`).expect(409);
        expect(blocked.body.message).toContain('líquido de um holerite');

        // A parcela do consignado só volta desfazendo o recebimento
        const reverse = await api(s).del(`/debts/${debtId}/payments/${debt.body.payments[0].id}`).expect(409);
        expect(reverse.body.message).toContain('descontada no holerite');

        // Mês seguinte: o INSS sugerido passa a ser a média do que veio
        const next = await api(s).get(`/recurrences/${salary.id}?month=2027-01`).expect(200);
        expect(next.body.items[2].suggested).toBe('685.26');
    });

    it('desfazer o recebimento apaga o lançamento e devolve a parcela à dívida', async () => {
        const s = await newSession();
        const debtId = await newConsignado(s);
        const salary = await newSalary(s, debtId);

        await api(s).post(`/recurrences/${salary.id}/pay`).send({ month: MONTH, date: `${MONTH}-05` }).expect(201);
        const undone = await api(s).del(`/recurrences/${salary.id}/pay?month=${MONTH}`).expect(200);

        expect(undone.body.occurrence.transaction).toBeNull();
        const debt = await api(s).get(`/debts/${debtId}`).expect(200);
        expect(debt.body.payments).toHaveLength(0);
        expect(debt.body.currentBalance).toBe('10000.00');
        expect(debt.body.remainingInstallments).toBe(29);

        // e dá para receber de novo
        await api(s).post(`/recurrences/${salary.id}/pay`).send({ month: MONTH, date: `${MONTH}-05` }).expect(201);
    });

    it('receber duas vezes no mesmo mês dá 409 e não paga a dívida duas vezes', async () => {
        const s = await newSession();
        const debtId = await newConsignado(s);
        const salary = await newSalary(s, debtId);

        await api(s).post(`/recurrences/${salary.id}/pay`).send({ month: MONTH }).expect(201);
        await api(s).post(`/recurrences/${salary.id}/pay`).send({ month: MONTH }).expect(409);

        const debt = await api(s).get(`/debts/${debtId}`).expect(200);
        expect(debt.body.payments).toHaveLength(1);
    });
});

describe('consignado descontado em folha', () => {
    it('sai das próximas contas e da previsão, porque a parcela já está no líquido', async () => {
        const s = await newSession();
        // vence daqui a 3 dias: dentro dos 15 dias das próximas contas
        const dueDay = new Date(Date.now() + 3 * 86_400_000).getUTCDate();
        const debtId = await newConsignado(s, Math.min(dueDay, 28));

        // Antes do holerite: é uma conta a pagar e uma saída na previsão
        const before = await api(s).get('/overview').expect(200);
        expect(before.body.upcoming.items.some((i: { refId: string }) => i.refId === debtId)).toBe(true);
        const forecastBefore = await api(s).get('/forecast?months=3').expect(200);
        expect(Number(forecastBefore.body.items[1].debtPayments)).toBeGreaterThan(0);

        await newSalary(s, debtId);

        const debt = await api(s).get(`/debts/${debtId}`).expect(200);
        expect(debt.body.payroll).toMatchObject({ description: 'Salário' });

        const after = await api(s).get('/overview').expect(200);
        expect(after.body.upcoming.items.some((i: { refId: string }) => i.refId === debtId)).toBe(false);
        const forecastAfter = await api(s).get('/forecast?months=3').expect(200);
        expect(forecastAfter.body.items[1].debtPayments).toBe('0.00');
        // e o salário entra com o líquido (já sem a parcela)
        expect(forecastAfter.body.items[1].fixedIncome).toBe('4618.49');
    });
});