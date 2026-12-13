/**
 * Contas dos relatórios: evolução mês a mês, patrimônio e resumo do ano.
 * Sem import do Prisma de propósito: roda nos testes sem o client gerado.
 */

export type TxType = 'INCOME' | 'EXPENSE' | 'TRANSFER';

export interface ReportTx {
    type: TxType;
    amount: number;
    /** AAAA-MM-DD */
    date: string;
    categoryId: string | null;
    accountId: string;
    destinationAccountId: string | null;
}

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/** Os `count` meses terminando em `last` (AAAA-MM), do mais antigo para o mais novo. */
export function monthsEndingAt(last: string, count: number): string[] {
    const [y, m] = last.split('-').map(Number);
    return Array.from({ length: count }, (_, i) => {
        const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    });
}

/** Último dia do mês, AAAA-MM-DD. */
export function monthEnd(month: string): string {
    const [y, m] = month.split('-').map(Number);
    const day = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${month}-${String(day).padStart(2, '0')}`;
}

/**
 * Entradas e saídas de cada mês, e as saídas por categoria. Transferências (entre contas,
 * pagamento de fatura, aplicação) não são nem entrada nem saída.
 */
export function monthlyTotals(txs: ReportTx[], months: string[]) {
    const index = new Map(months.map((m, i) => [m, i]));
    const income = months.map(() => 0);
    const expense = months.map(() => 0);
    const byCategory = new Map<string | null, number[]>();

    for (const t of txs) {
        const i = index.get(t.date.slice(0, 7));
        if (i === undefined || t.type === 'TRANSFER') continue;
        if (t.type === 'INCOME') {
            income[i] += t.amount;
            continue;
        }
        expense[i] += t.amount;
        const row = byCategory.get(t.categoryId) ?? months.map(() => 0);
        row[i] += t.amount;
        byCategory.set(t.categoryId, row);
    }

    return {
        income: income.map(round2),
        expense: expense.map(round2),
        categories: [...byCategory.entries()]
            .map(([categoryId, values]) => ({
                categoryId,
                values: values.map(round2),
                total: round2(values.reduce((s, v) => s + v, 0)),
            }))
            .sort((a, b) => b.total - a.total),
    };
}

export interface NetWorthAccount {
    id: string;
    type: string;
    initialBalance: number;
}

export interface NetWorthPoint {
    month: string;
    /** Contas, carteira e poupança */
    cash: number;
    /** Faturas em aberto dos cartões (negativo = quanto se deve) */
    cards: number;
    /** Investimentos pelo valor de mercado (sem foto da carteira: pelo que foi aplicado) */
    investments: number;
    total: number;
}

/**
 * Patrimônio no fim de cada mês: saldo de cada conta até aquele dia, com os investimentos
 * pela foto diária da carteira mais recente até ali. Antes da primeira foto, vale o
 * aplicado (saldo da conta de investimentos).
 */
export function netWorthSeries(
    accounts: NetWorthAccount[],
    txs: ReportTx[],
    snapshots: { date: string; value: number }[],
    months: string[],
): NetWorthPoint[] {
    const sortedTx = [...txs].sort((a, b) => a.date.localeCompare(b.date));
    const sortedSnaps = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
    const balance = new Map(accounts.map((a) => [a.id, a.initialBalance]));
    const typeOf = new Map(accounts.map((a) => [a.id, a.type]));
    const add = (id: string | null, delta: number) => {
        if (id && balance.has(id)) balance.set(id, (balance.get(id) ?? 0) + delta);
    };

    let t = 0;
    let s = 0;
    let lastSnapshot: number | null = null;
    return months.map((month) => {
        const end = monthEnd(month);
        for (; t < sortedTx.length && sortedTx[t].date <= end; t++) {
            const tx = sortedTx[t];
            if (tx.type === 'INCOME') add(tx.accountId, tx.amount);
            else if (tx.type === 'EXPENSE') add(tx.accountId, -tx.amount);
            else {
                add(tx.accountId, -tx.amount);
                add(tx.destinationAccountId, tx.amount);
            }
        }
        for (; s < sortedSnaps.length && sortedSnaps[s].date <= end; s++) lastSnapshot = sortedSnaps[s].value;

        let cash = 0;
        let cards = 0;
        let invested = 0;
        for (const [id, value] of balance) {
            const type = typeOf.get(id);
            if (type === 'CREDIT_CARD') cards += value;
            else if (type === 'INVESTMENT') invested += value;
            else cash += value;
        }
        const investments = lastSnapshot ?? invested;
        return {
            month,
            cash: round2(cash),
            cards: round2(cards),
            investments: round2(investments),
            total: round2(cash + cards + investments),
        };
    });
}

/** Linha de holerite → INSS, IRRF ou outro desconto, pelo modo do item ou, sem item, pelo nome. */
export function payslipLineTax(mode: string | null, name: string): 'INSS' | 'IRRF' | null {
    if (mode === 'INSS' || mode === 'IRRF') return mode;
    if (mode) return null;
    if (/\binss\b/i.test(name)) return 'INSS';
    if (/\b(irrf|ir|imposto de renda)\b/i.test(name)) return 'IRRF';
    return null;
}