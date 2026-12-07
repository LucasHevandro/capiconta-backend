const UNIT_MS = {
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
} as const;

export const DURATION_REGEX = /^(\d+)([smhd])$/;

/**
 * "15m", "12h", "7d" → milissegundos. Formato fora do padrão lança erro em vez de cair
 * num valor padrão: "15min" ou "1w" não podem virar, em silêncio, um token de 7 dias.
 */
export function parseDuration(value: string): number {
    const match = DURATION_REGEX.exec(value.trim());
    if (!match || Number(match[1]) <= 0) {
        throw new Error(`Duração inválida: "${value}". Use número + s, m, h ou d (ex.: 15m, 7d).`);
    }
    return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}