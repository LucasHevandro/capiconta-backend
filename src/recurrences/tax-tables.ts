import { roundMoney } from '../common/money';

/** Arredonda o valor exato da conta: 1621 × 0,075 = 121,575 → 121,58 (o float daria 121,57). */
const money = (value: number) => roundMoney(value + (value >= 0 ? 1e-9 : -1e-9));

/**
 * Tabelas do INSS (empregado) e do IRRF mensal. Funções puras: o holerite usa para
 * preencher sozinho os descontos de INSS e IRRF a partir dos proventos do mês.
 *
 * 2026:
 * - INSS: Portaria Interministerial MPS/MF nº 13/2026 (a partir de 01/01/2026), progressiva por faixa.
 * - IRRF: tabela progressiva mensal vigente desde maio de 2025, com o redutor da Lei nº 15.270/2025
 *   (isenção até R$ 5.000 e redução parcial até R$ 7.350 de rendimentos tributáveis).
 *
 * Mês sem tabela cadastrada usa a mais próxima, e `exact` volta false: a tela avisa que é estimativa.
 */

interface Band {
    /** Limite superior da faixa; null = sem limite */
    upTo: number | null;
    rate: number;
    /** IRRF: parcela a deduzir */
    deduction?: number;
}

export interface TaxTable {
    /** Primeiro mês (AAAA-MM) em que vale */
    from: string;
    /** Último mês em que vale (inclusive); null = até a próxima tabela */
    until: string | null;
    /** Faixas do INSS; a última termina no teto */
    inss: Band[];
    irrf: Band[];
    /** Dedução por dependente no IRRF */
    dependent: number;
    /** Desconto simplificado mensal: substitui as deduções legais quando é maior */
    simplified: number;
    /** Redutor da Lei 15.270/2025, sobre os rendimentos tributáveis brutos */
    reducer: { exemptUpTo: number; maxReduction: number; partialUpTo: number; a: number; b: number } | null;
}

export const TAX_TABLES: TaxTable[] = [
    {
        from: '2026-01',
        until: '2026-12',
        inss: [
            { upTo: 1621.0, rate: 0.075 },
            { upTo: 2902.84, rate: 0.09 },
            { upTo: 4354.27, rate: 0.12 },
            { upTo: 8475.55, rate: 0.14 },
        ],
        irrf: [
            { upTo: 2428.8, rate: 0, deduction: 0 },
            { upTo: 2826.65, rate: 0.075, deduction: 182.16 },
            { upTo: 3751.05, rate: 0.15, deduction: 394.16 },
            { upTo: 4664.68, rate: 0.225, deduction: 675.49 },
            { upTo: null, rate: 0.275, deduction: 908.73 },
        ],
        dependent: 189.59,
        simplified: 607.2,
        reducer: { exemptUpTo: 5000, maxReduction: 312.89, partialUpTo: 7350, a: 978.62, b: 0.133145 },
    },
];

/** Tabela do mês (AAAA-MM). Sem mês, a do mês atual. */
export function taxTableFor(month?: string): { table: TaxTable; exact: boolean } {
    const target = month ?? new Date().toISOString().slice(0, 7);
    const exact = TAX_TABLES.find((t) => target >= t.from && (t.until === null || target <= t.until));
    if (exact) return { table: exact, exact: true };

    // A mais próxima: antes da primeira, a primeira; depois da última, a última
    const sorted = [...TAX_TABLES].sort((a, b) => a.from.localeCompare(b.from));
    const table = target < sorted[0].from ? sorted[0] : sorted[sorted.length - 1];
    return { table, exact: false };
}

/** INSS do empregado: cada faixa com a sua alíquota, até o teto. */
export function inssFor(gross: number, table: TaxTable): number {
    let previous = 0;
    let total = 0;
    for (const band of table.inss) {
        if (gross <= previous) break;
        const top = band.upTo ?? gross;
        total += (Math.min(gross, top) - previous) * band.rate;
        previous = top;
    }
    return money(Math.max(total, 0));
}

/**
 * IRRF mensal:
 * 1. base = bruto − maior entre (INSS + dependentes) e o desconto simplificado;
 * 2. tabela progressiva (alíquota − parcela a deduzir);
 * 3. redutor da Lei 15.270/2025 sobre o bruto.
 */
export function irrfFor(gross: number, inss: number, dependents: number, table: TaxTable): number {
    const legal = inss + Math.max(0, dependents) * table.dependent;
    const base = Math.max(0, gross - Math.max(legal, table.simplified));
    const band = table.irrf.find((b) => b.upTo === null || base <= b.upTo) ?? table.irrf[table.irrf.length - 1];
    const tax = money(Math.max(0, base * band.rate - (band.deduction ?? 0)));

    let reduction = 0;
    const r = table.reducer;
    if (r && tax > 0) {
        if (gross <= r.exemptUpTo) reduction = Math.min(tax, r.maxReduction);
        else if (gross <= r.partialUpTo) reduction = Math.min(tax, Math.max(0, r.a - r.b * gross));
    }
    return money(Math.max(0, tax - reduction));
}

/**
 * INSS e IRRF do mês a partir do bruto. `inss` informado (a pessoa corrigiu o valor no holerite)
 * entra no lugar do calculado na base do IRRF.
 */
export function payslipTaxes(gross: number, options: { dependents?: number; month?: string; inss?: number | null } = {}) {
    const { table, exact } = taxTableFor(options.month);
    const inss = options.inss ?? inssFor(gross, table);
    return { inss, irrf: irrfFor(gross, inss, options.dependents ?? 0, table), exact, tableFrom: table.from };
}