/**
 * Dias mínimos do mês para projetar o ritmo de gasto. Antes disso, uma despesa grande
 * no começo do mês (aluguel, compra do mês no mercado) vira um ritmo absurdo:
 * 1.950 em 7 dias → 8.600 no mês.
 */
export const MIN_PACE_DAYS = 15;

/**
 * Gasto projetado para o mês inteiro pelo ritmo até hoje (nunca menos que o já gasto),
 * ou null quando ainda é cedo para projetar.
 */
export function projectMonthPace(spent: number, day: number, daysInMonth: number): number | null {
    if (day < MIN_PACE_DAYS) return null;
    return Math.max(spent, (spent / day) * daysInMonth);
}