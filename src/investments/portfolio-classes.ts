/**
 * Classes da carteira: o agrupamento que a pessoa usa para definir a carteira ideal.
 * Cada ativo entra numa classe pelo tipo; a pessoa pode trocar (ex.: IVVB11 para Internacional).
 *
 * Sem import do Prisma de propósito: as regras rodam nos testes sem o client gerado.
 */
export const PORTFOLIO_CLASSES = ['FIXED_INCOME', 'STOCKS', 'REIT', 'INTERNATIONAL', 'CRYPTO'] as const;
export type PortfolioClassName = (typeof PORTFOLIO_CLASSES)[number];

export const PORTFOLIO_CLASS_LABEL: Record<PortfolioClassName, string> = {
    FIXED_INCOME: 'Renda fixa',
    STOCKS: 'Ações',
    REIT: 'Fundos imobiliários',
    INTERNATIONAL: 'Internacional',
    CRYPTO: 'Criptomoedas',
};

// BDR (AAPL34, MSFT34) e BDR de ETF (BIVB39) terminam em 31–35 ou 39; ações daqui terminam em 3–8 ou 11
const BDR_TICKER = /[a-z]3[1-59]$/i;

/** Classe que o ativo recebe quando a pessoa não escolheu nenhuma. */
export function defaultPortfolioClass(kind: string, ticker: string | null): PortfolioClassName {
    switch (kind) {
        case 'FIXED_INCOME':
            return 'FIXED_INCOME';
        case 'REIT':
            return 'REIT';
        case 'CRYPTO':
            return 'CRYPTO';
        default:
            // STOCK e ETF
            return ticker && BDR_TICKER.test(ticker) ? 'INTERNATIONAL' : 'STOCKS';
    }
}

/** Escolha da pessoa ou, sem escolha, a padrão. */
export function effectivePortfolioClass(investment: {
    kind: string;
    ticker: string | null;
    portfolioClass: string | null;
}): PortfolioClassName {
    return (investment.portfolioClass as PortfolioClassName | null) ?? defaultPortfolioClass(investment.kind, investment.ticker);
}

/** Igual à padrão não precisa ser guardada: assim, se a regra padrão melhorar, o ativo acompanha. */
export function storedPortfolioClass(
    kind: string,
    ticker: string | null,
    chosen: PortfolioClassName | null,
): PortfolioClassName | null {
    if (chosen === null) return null;
    return chosen === defaultPortfolioClass(kind, ticker) ? null : chosen;
}

export interface TargetInput {
    class: PortfolioClassName;
    percent: number;
}

/**
 * Confere a carteira ideal. Lista vazia = sem carteira ideal.
 * Devolve a mensagem de erro, ou null se estiver certa.
 */
export function targetsError(targets: TargetInput[]): string | null {
    if (targets.length === 0) return null;
    const seen = new Set<string>();
    for (const t of targets) {
        if (seen.has(t.class)) return 'Cada classe aparece uma vez só.';
        seen.add(t.class);
        if (t.percent < 0 || t.percent > 100) return 'Cada percentual fica entre 0% e 100%.';
    }
    const total = targets.reduce((sum, t) => sum + t.percent, 0);
    if (Math.abs(total - 100) > 0.001) {
        return `Os percentuais somam ${formatPercent(total)}%. A soma precisa ser 100%.`;
    }
    return null;
}

const formatPercent = (v: number) => (Math.round(v * 100) / 100).toString().replace('.', ',');

const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

/**
 * Valor, percentual atual e meta de cada classe, sempre as cinco e na ordem fixa.
 * target é null quando a pessoa não definiu a carteira ideal.
 */
export function classAllocation(
    items: { class: PortfolioClassName; value: number }[],
    targets: TargetInput[],
) {
    const total = items.reduce((sum, i) => sum + i.value, 0);
    const configured = targets.length > 0;
    return PORTFOLIO_CLASSES.map((cls) => {
        const value = round2(items.filter((i) => i.class === cls).reduce((sum, i) => sum + i.value, 0));
        return {
            class: cls,
            value,
            percent: total > 0 ? Math.round((value / total) * 1000) / 10 : 0,
            target: configured ? (targets.find((t) => t.class === cls)?.percent ?? 0) : null,
        };
    });
}