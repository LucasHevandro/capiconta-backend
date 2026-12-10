/**
 * Rentabilidade da carteira pelas fotos diárias, sem contar o dinheiro que entrou ou saiu
 * como ganho (retorno ponderado no tempo).
 *
 * Cada foto guarda o valor da carteira e o "aportado líquido" naquele momento
 * (compras e aplicações − vendas, resgates e proventos recebidos). A diferença do aportado
 * entre duas fotos é o dinheiro que entrou (positivo) ou saiu (negativo) no intervalo;
 * considera-se que ele já estava lá desde o começo do dia:
 *
 *     retorno do dia = valor de hoje / (valor de ontem + fluxo)
 *
 * Proventos contam como saída da carteira, então entram no retorno (retorno total).
 */

export interface Snapshot {
    date: string; // AAAA-MM-DD
    value: number;
    net: number; // aportado líquido
}

export interface ReturnPoint {
    date: string;
    /** Rentabilidade acumulada desde a primeira foto do período, em % */
    cumulative: number;
}

export function timeWeightedReturns(snapshots: Snapshot[]): ReturnPoint[] {
    if (snapshots.length === 0) return [];
    let factor = 1;
    const points: ReturnPoint[] = [{ date: snapshots[0].date, cumulative: 0 }];
    for (let i = 1; i < snapshots.length; i++) {
        const prev = snapshots[i - 1];
        const cur = snapshots[i];
        const base = prev.value + (cur.net - prev.net);
        if (base > 0.005) factor *= cur.value / base;
        points.push({ date: cur.date, cumulative: (factor - 1) * 100 });
    }
    return points;
}

/** CDI acumulado (%) em cada data, desde a primeira: dias úteis d com início ≤ d < data. */
export function cdiCumulative(dates: string[], cdi: { date: string; value: number }[]): number[] {
    if (dates.length === 0) return [];
    const result: number[] = [];
    let factor = 1;
    let index = 0;
    while (index < cdi.length && cdi[index].date < dates[0]) index++;
    for (const date of dates) {
        while (index < cdi.length && cdi[index].date < date) {
            factor *= 1 + cdi[index].value / 100;
            index++;
        }
        result.push((factor - 1) * 100);
    }
    return result;
}

/** Até ~maxPoints pontos, sempre com o primeiro e o último. */
export function samplePoints<T>(points: T[], maxPoints = 120): T[] {
    if (points.length <= maxPoints) return points;
    const step = Math.ceil(points.length / maxPoints);
    const sampled = points.filter((_, i) => i % step === 0);
    if (sampled[sampled.length - 1] !== points[points.length - 1]) sampled.push(points[points.length - 1]);
    return sampled;
}

/** Ganho em reais e em % de um período: variação do valor menos o que entrou ou saiu. */
export function periodGain(base: Snapshot, last: Snapshot, returns: ReturnPoint[]) {
    const gain = last.value - base.value - (last.net - base.net);
    const from = returns.find((p) => p.date === base.date)?.cumulative ?? 0;
    const to = returns.find((p) => p.date === last.date)?.cumulative ?? 0;
    const percent = ((1 + to / 100) / (1 + from / 100) - 1) * 100;
    return { gain, percent };
}