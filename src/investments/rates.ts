/**
 * Taxas de referência dos simuladores. Funções puras: o service busca o último CDI
 * guardado e chama estas.
 */

/** Dias úteis num ano, a convenção do CDI. */
const BUSINESS_DAYS = 252;

/** CDI diário (% ao dia, série 12 do Banco Central) → % ao ano: (1 + d)^252 − 1. */
export function annualizeDaily(dailyPercent: number): number {
    const annual = (Math.pow(1 + dailyPercent / 100, BUSINESS_DAYS) - 1) * 100;
    return Math.round(annual * 100) / 100;
}

/**
 * Poupança com a Selic acima de 8,5% a.a.: 0,5% ao mês + TR. A TR fica de fora (perto de
 * zero e sem série guardada); a tela avisa "+ TR".
 */
export const POUPANCA_MONTHLY = 0.5;

/** 0,5% ao mês → % ao ano. */
export function poupancaAnnual(monthlyPercent = POUPANCA_MONTHLY): number {
    return Math.round((Math.pow(1 + monthlyPercent / 100, 12) - 1) * 10000) / 100;
}