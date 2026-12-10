/**
 * Renda fixa: quanto vale cada aplicação, os impostos de um resgate e o líquido.
 * Tudo puro (sem banco), para testar com números conhecidos.
 *
 * Convenções:
 * - CDI (série 12 do Banco Central, % ao dia): rende em cada dia útil d com aplicação ≤ d < data.
 *   O fator do dia é 1 + CDI × (% do CDI contratado).
 * - Prefixado: (1 + taxa)^(dias úteis / 252).
 * - IPCA+ (estimativa): IPCA do mês (série 433) proporcional aos dias corridos do mês, mais a taxa
 *   real como no prefixado. Mês sem IPCA publicado usa o último publicado.
 * - Dias úteis: os dias com CDI publicado; depois do último, os dias de semana.
 * - Resgate: o valor informado é o que caiu na conta (líquido). Sai das aplicações mais antigas
 *   primeiro, como os bancos fazem.
 */

export type Indexer = 'CDI' | 'IPCA' | 'PREFIXED';

export interface FixedIncomeTerms {
    indexer: Indexer;
    /** CDI: % do CDI (110). IPCA: taxa real a.a. (6.8). Prefixado: taxa a.a. (13.5). */
    rate: number;
    taxExempt: boolean;
}

export interface FixedIncomeOperation {
    kind: 'BUY' | 'SELL';
    date: string; // AAAA-MM-DD
    amount: number; // aplicado ou líquido resgatado
}

export interface IndexSeries {
    /** CDI diário, % ao dia, em ordem de data. */
    cdi: { date: string; value: number }[];
    /** IPCA mensal, % ao mês, em ordem de mês (AAAA-MM). */
    ipca: { month: string; value: number }[];
}

export interface FixedIncomeValue {
    /** Quanto do dinheiro aplicado ainda está lá (sem rendimento). */
    invested: number;
    gross: number;
    gain: number;
    iof: number;
    ir: number;
    /** O que cairia na conta resgatando tudo na data. */
    net: number;
    /** Alíquota de IR de hoje, se todas as aplicações estão na mesma faixa (0 se isento). */
    irRate: number | null;
    /** Próxima queda de alíquota de alguma aplicação. */
    nextIrDrop: { date: string; rate: number } | null;
    /** Até quando há índice publicado (CDI: último dia; IPCA: último mês). null no prefixado. */
    ratesUntil: string | null;
    /** Data do primeiro resgate maior que o líquido disponível; null se nunca. */
    oversoldAt: string | null;
}

const DAY_MS = 86_400_000;
const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date: string, days: number) => new Date(toTime(date) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY_MS);
const isWeekday = (date: string) => {
    const day = new Date(toTime(date)).getUTCDay();
    return day !== 0 && day !== 6;
};
const daysInMonth = (month: string) => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const nextMonth = (month: string) => {
    const [y, m] = month.split('-').map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/** Primeiro índice com date >= alvo (busca binária). */
function lowerBound(list: { date: string }[], target: string) {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].date < target) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

// ─── Impostos ───────────────────────────────────────────────────────────────

/** IOF regressivo sobre o rendimento, por dias corridos (0 a 29). A partir de 30 dias, zero. */
const IOF_TABLE = [
    100, 96, 93, 90, 86, 83, 80, 76, 73, 70, 66, 63, 60, 56, 53, 50, 46, 43, 40, 36, 33, 30, 26, 23, 20, 16, 13, 10, 6, 3,
];

/** Tabela regressiva do IR na renda fixa, por dias corridos. */
export function irRateFor(days: number): number {
    if (days <= 180) return 22.5;
    if (days <= 360) return 20;
    if (days <= 720) return 17.5;
    return 15;
}

export function iofRateFor(days: number): number {
    return days < 30 ? IOF_TABLE[Math.max(days, 0)] : 0;
}

/** IOF e IR sobre o rendimento. O IR incide sobre o rendimento já sem o IOF. */
export function taxesOn(gain: number, days: number, exempt: boolean) {
    if (gain <= 0) return { iof: 0, ir: 0 };
    const iof = (gain * iofRateFor(days)) / 100;
    const ir = exempt ? 0 : ((gain - iof) * irRateFor(days)) / 100;
    return { iof, ir };
}

// ─── Rendimento ─────────────────────────────────────────────────────────────

/** Fator de correção de uma data até outra (início incluso, fim não). */
export function createAccrual(terms: FixedIncomeTerms, series: IndexSeries) {
    const cdi = series.cdi;
    const lastCdi = cdi.length ? cdi[cdi.length - 1].date : null;

    const businessDays = (from: string, to: string) => {
        if (to <= from) return 0;
        let count = 0;
        let cursor = from;
        if (lastCdi && from <= lastCdi) {
            const end = to <= lastCdi ? to : addDays(lastCdi, 1);
            count += lowerBound(cdi, end) - lowerBound(cdi, from);
            cursor = end;
        }
        for (; cursor < to; cursor = addDays(cursor, 1)) {
            if (isWeekday(cursor)) count += 1;
        }
        return count;
    };

    const fixedRate = (from: string, to: string) => Math.pow(1 + terms.rate / 100, businessDays(from, to) / 252);

    if (terms.indexer === 'CDI') {
        return (from: string, to: string) => {
            let factor = 1;
            for (let i = lowerBound(cdi, from); i < cdi.length && cdi[i].date < to; i++) {
                factor *= 1 + (cdi[i].value / 100) * (terms.rate / 100);
            }
            return factor;
        };
    }

    if (terms.indexer === 'PREFIXED') return fixedRate;

    // IPCA + taxa real
    const ipca = new Map(series.ipca.map((p) => [p.month, p.value]));
    const lastIpca = series.ipca.length ? series.ipca[series.ipca.length - 1] : null;
    const ipcaOf = (month: string) => ipca.get(month) ?? (lastIpca && month > lastIpca.month ? lastIpca.value : 0);

    return (from: string, to: string) => {
        if (to <= from) return 1;
        let factor = fixedRate(from, to);
        for (let month = from.slice(0, 7); `${month}-01` < to; month = nextMonth(month)) {
            const start = `${month}-01` > from ? `${month}-01` : from;
            const nextStart = `${nextMonth(month)}-01`;
            const end = nextStart < to ? nextStart : to;
            factor *= Math.pow(1 + ipcaOf(month) / 100, daysBetween(start, end) / daysInMonth(month));
        }
        return factor;
    };
}

interface Lot {
    date: string;
    principal: number;
}

function lotValue(lot: Lot, at: string, accrual: (from: string, to: string) => number, exempt: boolean) {
    const gross = lot.principal * accrual(lot.date, at);
    const days = daysBetween(lot.date, at);
    const { iof, ir } = taxesOn(gross - lot.principal, days, exempt);
    return { gross, iof, ir, net: gross - iof - ir, days };
}

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

export function valueFixedIncome(
    operations: FixedIncomeOperation[],
    terms: FixedIncomeTerms,
    series: IndexSeries,
    asOf: string,
): FixedIncomeValue {
    const accrual = createAccrual(terms, series);
    const sorted = operations
        .map((op, index) => ({ op, index }))
        .sort((a, b) => (a.op.date === b.op.date ? a.index - b.index : a.op.date < b.op.date ? -1 : 1))
        .map(({ op }) => op);

    let lots: Lot[] = [];
    let oversoldAt: string | null = null;

    for (const op of sorted) {
        if (op.kind === 'BUY') {
            lots.push({ date: op.date, principal: op.amount });
            continue;
        }
        let remaining = op.amount;
        const kept: Lot[] = [];
        for (const lot of lots) {
            if (remaining <= 0.005) {
                kept.push(lot);
                continue;
            }
            const { net } = lotValue(lot, op.date, accrual, terms.taxExempt);
            if (net <= remaining + 0.005) {
                remaining -= net;
            } else {
                kept.push({ ...lot, principal: lot.principal * (1 - remaining / net) });
                remaining = 0;
            }
        }
        lots = kept;
        if (remaining > 0.01) oversoldAt ??= op.date;
    }

    let invested = 0, gross = 0, iof = 0, ir = 0;
    const bands = new Set<number>();
    let nextIrDrop: FixedIncomeValue['nextIrDrop'] = null;

    for (const lot of lots) {
        const v = lotValue(lot, asOf, accrual, terms.taxExempt);
        invested += lot.principal;
        gross += v.gross;
        iof += v.iof;
        ir += v.ir;
        if (terms.taxExempt) continue;

        bands.add(irRateFor(v.days));
        const boundary = [181, 361, 721].find((b) => b > v.days);
        if (boundary !== undefined) {
            const date = addDays(lot.date, boundary);
            if (!nextIrDrop || date < nextIrDrop.date) nextIrDrop = { date, rate: irRateFor(boundary) };
        }
    }

    const ratesUntil =
        terms.indexer === 'CDI'
            ? (series.cdi.at(-1)?.date ?? null)
            : terms.indexer === 'IPCA'
                ? (series.ipca.at(-1)?.month ?? null)
                : null;

    return {
        invested: round2(invested),
        gross: round2(gross),
        gain: round2(gross - invested),
        iof: round2(iof),
        ir: round2(ir),
        net: round2(gross - iof - ir),
        irRate: lots.length === 0 ? null : terms.taxExempt ? 0 : bands.size === 1 ? [...bands][0] : null,
        nextIrDrop,
        ratesUntil,
        oversoldAt,
    };
}