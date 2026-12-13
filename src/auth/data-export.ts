/**
 * Arquivo de "Baixar meus dados" (portabilidade, LGPD art. 18).
 * Sem import do Prisma de propósito: roda nos testes sem o client gerado.
 */
export const EXPORT_VERSION = 1;

/** Campos que não fazem sentido fora do app: o dono é sempre a própria pessoa. */
const DROPPED_KEYS = new Set(['userId']);

/**
 * Tira os campos internos (userId) em qualquer nível, mantendo Decimal e Date
 * como o JSON do Prisma já os escreve (texto e data ISO).
 */
export function cleanForExport<T>(value: T): T {
    if (Array.isArray(value)) return value.map((v) => cleanForExport(v)) as T;
    if (value === null || typeof value !== 'object' || value instanceof Date) return value;
    // Decimal do Prisma: tem toJSON e vira texto ("12.50")
    if (typeof (value as { toJSON?: unknown }).toJSON === 'function') return value;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
        if (!DROPPED_KEYS.has(key)) out[key] = cleanForExport(v);
    }
    return out as T;
}

/** capiconta-dados-2026-12-13.json */
export function exportFileName(today: Date): string {
    return `capiconta-dados-${today.toISOString().slice(0, 10)}.json`;
}