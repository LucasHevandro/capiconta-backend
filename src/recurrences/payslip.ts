import { roundMoney } from '../common/money';

/**
 * Regras do salário com holerite. Funções puras: o service só busca os itens e o
 * histórico e chama estas. Os tipos são os mesmos textos dos enums do Prisma.
 */

export type PayslipItemKind = 'EARNING' | 'DEDUCTION';
export type PayslipItemMode = 'FIXED' | 'PERCENT' | 'VARIABLE';

export interface PayslipItemRule {
    id: string;
    kind: PayslipItemKind;
    mode: PayslipItemMode;
    name: string;
    /** FIXED: o valor; VARIABLE: estimativa até haver holerites */
    amount: number | null;
    /** PERCENT: fração dos proventos fixos (0.06 = 6%) */
    percent: number | null;
    debtId?: string | null;
}

export interface PayslipValue {
    kind: PayslipItemKind;
    amount: number;
}

/** Soma dos proventos de valor fixo: a base dos percentuais. */
export function fixedEarnings(items: PayslipItemRule[]) {
    return roundMoney(
        items
            .filter((i) => i.kind === 'EARNING' && i.mode === 'FIXED')
            .reduce((sum, i) => sum + (i.amount ?? 0), 0),
    );
}

/**
 * Valor sugerido de cada item no mês:
 * - FIXED: o valor cadastrado;
 * - PERCENT: o percentual sobre os proventos fixos;
 * - VARIABLE: a média dos últimos holerites; sem histórico, a estimativa (ou zero).
 *
 * averages: média por item (id → valor), calculada pelo service com os últimos 3 holerites.
 */
export function payslipDefaults(items: PayslipItemRule[], averages: Map<string, number> = new Map()) {
    const base = fixedEarnings(items);
    const result = new Map<string, number>();

    for (const item of items) {
        let value: number;
        if (item.mode === 'FIXED') value = item.amount ?? 0;
        else if (item.mode === 'PERCENT') value = base * (item.percent ?? 0);
        else value = averages.get(item.id) ?? item.amount ?? 0;
        result.set(item.id, roundMoney(value));
    }

    return result;
}

/** Bruto, descontos e líquido de um holerite. */
export function payslipTotals(values: PayslipValue[]) {
    const gross = roundMoney(values.filter((v) => v.kind === 'EARNING').reduce((s, v) => s + v.amount, 0));
    const deductions = roundMoney(values.filter((v) => v.kind === 'DEDUCTION').reduce((s, v) => s + v.amount, 0));
    return { gross, deductions, net: roundMoney(gross - deductions) };
}

/** Líquido esperado do mês: o que a previsão e as contas fixas mostram antes de receber. */
export function payslipExpected(items: PayslipItemRule[], averages: Map<string, number> = new Map()) {
    const defaults = payslipDefaults(items, averages);
    return payslipTotals(items.map((i) => ({ kind: i.kind, amount: defaults.get(i.id) ?? 0 }))).net;
}

/**
 * Média dos últimos holerites por item, a partir das linhas já recebidas.
 * lines: do mais recente para o mais antigo; entram no máximo `months` por item.
 */
export function payslipAverages(
    lines: { recurrenceItemId: string | null; amount: number }[],
    months = 3,
) {
    const lastValues = new Map<string, number[]>();
    for (const line of lines) {
        if (!line.recurrenceItemId) continue;
        const list = lastValues.get(line.recurrenceItemId) ?? [];
        if (list.length < months) list.push(line.amount);
        lastValues.set(line.recurrenceItemId, list);
    }

    const result = new Map<string, number>();
    for (const [id, values] of lastValues) {
        result.set(id, roundMoney(values.reduce((s, v) => s + v, 0) / values.length));
    }
    return result;
}

/**
 * Confere a composição antes de salvar. Devolve a mensagem do primeiro problema, ou null.
 * Itens chegam já com o formato validado pelo DTO; aqui ficam as regras entre campos.
 */
export function payslipItemsError(items: Omit<PayslipItemRule, 'id'>[]): string | null {
    if (!items.some((i) => i.kind === 'EARNING')) {
        return 'O holerite precisa de pelo menos um provento (ex.: salário base).';
    }
    for (const item of items) {
        if (item.mode === 'FIXED' && (item.amount === null || item.amount < 0)) {
            return `Informe o valor de "${item.name}".`;
        }
        if (item.mode === 'PERCENT') {
            if (item.kind === 'EARNING') return `"${item.name}": percentual só vale para descontos.`;
            if (item.percent === null || item.percent <= 0 || item.percent > 1) {
                return `"${item.name}": o percentual precisa estar entre 0% e 100%.`;
            }
        }
        if (item.debtId && item.kind !== 'DEDUCTION') {
            return `"${item.name}": só um desconto pode pagar uma dívida.`;
        }
        if (item.debtId && item.mode === 'PERCENT') {
            return `"${item.name}": o desconto que paga uma dívida precisa ser de valor fixo ou informado no mês.`;
        }
    }

    const debtIds = items.map((i) => i.debtId).filter(Boolean);
    if (new Set(debtIds).size !== debtIds.length) {
        return 'Cada dívida só pode ser paga por um desconto do holerite.';
    }

    const expected = payslipExpected(items.map((i, index) => ({ ...i, id: String(index) })));
    if (expected <= 0) {
        return 'Os descontos passam dos proventos: o líquido esperado precisa ser maior que zero.';
    }
    return null;
}