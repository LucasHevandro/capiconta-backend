import { Prisma } from '../generated/prisma/client';
import { roundMoney } from '../common/money';

export type InvestmentKindValue = 'FIXED_INCOME' | 'STOCK' | 'REIT' | 'ETF' | 'CRYPTO';
export type OperationKindValue = 'BUY' | 'SELL';

/** Regra de negócio quebrada; o service transforma em 400 com a mesma mensagem. */
export class InvestmentRuleError extends Error { }

export const isFixedIncome = (kind: InvestmentKindValue) => kind === 'FIXED_INCOME';

const B3_TICKER = /^[A-Z]{4}\d{1,2}$/; // ITSA4, MXRF11, IVVB11, AAPL34
const COINGECKO_ID = /^[a-z0-9][a-z0-9-]{1,59}$/; // bitcoin, ethereum, usd-coin

/**
 * Código do ativo como guardamos:
 * - bolsa: maiúsculas, sem o "F" do mercado fracionário (ITSA4F → ITSA4);
 * - cripto: id da CoinGecko em minúsculas;
 * - renda fixa: não tem código.
 */
export function normalizeTicker(kind: InvestmentKindValue, raw?: string | null): string | null {
    const value = raw?.trim() ?? '';

    if (isFixedIncome(kind)) {
        if (value) throw new InvestmentRuleError('Renda fixa não tem código. Deixe o campo vazio.');
        return null;
    }
    if (!value) {
        throw new InvestmentRuleError(
            kind === 'CRYPTO' ? 'Escolha a moeda.' : 'Informe o código do ativo na B3 (ex.: ITSA4).',
        );
    }
    if (kind === 'CRYPTO') {
        const id = value.toLowerCase();
        if (!COINGECKO_ID.test(id)) throw new InvestmentRuleError('Moeda não reconhecida.');
        return id;
    }

    let ticker = value.toUpperCase();
    if (/^[A-Z]{4}\d{1,2}F$/.test(ticker)) ticker = ticker.slice(0, -1);
    if (!B3_TICKER.test(ticker)) {
        throw new InvestmentRuleError(`"${value}" não parece um código da B3 (ex.: ITSA4, MXRF11).`);
    }
    return ticker;
}

export interface OperationInput {
    amount?: number;
    quantity?: number;
    price?: number;
    fees?: number;
}

export interface OperationValues {
    /** Quanto sai da conta (compra) ou volta para ela (venda). */
    amount: number;
    quantity: number | null;
    price: number | null;
    fees: number;
}

/**
 * Valor da operação:
 * - renda fixa: o valor informado;
 * - bolsa e cripto: quantidade × preço, mais as taxas na compra e menos na venda.
 */
export function operationValues(
    kind: InvestmentKindValue,
    operation: OperationKindValue,
    input: OperationInput,
): OperationValues {
    if (isFixedIncome(kind)) {
        if (input.quantity !== undefined || input.price !== undefined) {
            throw new InvestmentRuleError('Na renda fixa informe só o valor, sem quantidade e preço.');
        }
        if (input.amount === undefined) {
            throw new InvestmentRuleError(operation === 'BUY' ? 'Informe o valor aplicado.' : 'Informe o valor resgatado.');
        }
        return { amount: roundMoney(input.amount), quantity: null, price: null, fees: 0 };
    }

    if (input.amount !== undefined) {
        throw new InvestmentRuleError('Informe quantidade e preço; o valor total é calculado.');
    }
    if (input.quantity === undefined || input.price === undefined) {
        throw new InvestmentRuleError('Informe a quantidade e o preço.');
    }

    const fees = roundMoney(input.fees ?? 0);
    const gross = new Prisma.Decimal(input.quantity).times(input.price);
    const amount = roundMoney(operation === 'BUY' ? gross.plus(fees) : gross.minus(fees));
    if (amount <= 0) {
        throw new InvestmentRuleError('As taxas são maiores que o valor da venda.');
    }
    return { amount, quantity: input.quantity, price: input.price, fees };
}

/** Quantidade para a resposta: até 8 casas, sem zeros sobrando ("100", "0.0042"). */
export function formatQuantity(value: number | Prisma.Decimal): string {
    return new Prisma.Decimal(value).toFixed(8).replace(/\.?0+$/, '');
}