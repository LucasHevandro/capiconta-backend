/**
 * Resumo do mês que fechou, enviado no começo do mês seguinte por e-mail e notificação.
 * Sem import do Prisma de propósito: roda nos testes sem o client gerado.
 */

export interface MonthlySummaryInput {
    /** AAAA-MM: o mês que fechou */
    month: string;
    income: number;
    expense: number;
    /** Mês anterior a ele, para comparar; null sem histórico */
    previous: { income: number; expense: number } | null;
    /** Gasto por categoria no mês, do maior para o menor */
    categories: { name: string; amount: number; previous: number }[];
}

export interface MonthlySummary {
    subject: string;
    /** Notificação: título e texto curtos */
    pushTitle: string;
    pushBody: string;
    /** E-mail: frase de abertura e os destaques */
    headline: string;
    highlights: string[];
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// Espaço comum no lugar do não separável do Intl: assunto de e-mail e notificação ficam iguais em todo lugar
const brl = (v: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v).replace(/ /g, ' ');
const capitalize = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Mês anterior ao AAAA-MM dado. */
export function previousMonth(month: string): string {
    const [y, m] = month.split('-').map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** null quando não houve nada no mês: quem não usou o app não recebe resumo vazio. */
export function monthlySummary(input: MonthlySummaryInput): MonthlySummary | null {
    if (input.income === 0 && input.expense === 0) return null;

    const name = MONTHS[Number(input.month.slice(5, 7)) - 1];
    const balance = Math.round((input.income - input.expense) * 100) / 100;
    const closed = balance >= 0 ? `fechou com ${brl(balance)} de sobra` : `fechou com ${brl(-balance)} a mais de gastos que entradas`;

    const highlights: string[] = [`Entradas: ${brl(input.income)} · Saídas: ${brl(input.expense)}`];

    if (input.previous && input.previous.expense > 0) {
        const diff = input.expense - input.previous.expense;
        const pct = Math.round((Math.abs(diff) / input.previous.expense) * 100);
        if (pct >= 1) {
            highlights.push(`Você gastou ${pct}% ${diff > 0 ? 'a mais' : 'a menos'} que no mês anterior (${brl(input.previous.expense)}).`);
        }
    }

    const top = input.categories[0];
    if (top) highlights.push(`Maior gasto: ${top.name}, com ${brl(top.amount)}.`);

    // A categoria que mais cresceu, se cresceu de verdade (mais de R$ 50 e 20%)
    const grew = [...input.categories]
        .map((c) => ({ ...c, diff: c.amount - c.previous }))
        .filter((c) => c.diff > 50 && (c.previous === 0 || c.diff / c.previous > 0.2))
        .sort((a, b) => b.diff - a.diff)[0];
    if (grew && grew.name !== top?.name) highlights.push(`${grew.name} subiu ${brl(grew.diff)} em relação ao mês anterior.`);

    return {
        subject: `${capitalize(name)} ${closed}`,
        pushTitle: `${capitalize(name)} ${closed}`,
        pushBody: highlights.slice(0, 2).join(' '),
        headline: `${capitalize(name)} ${closed}.`,
        highlights,
    };
}