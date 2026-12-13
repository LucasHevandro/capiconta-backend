/**
 * Importação de extrato: o que já foi lançado não entra de novo.
 * Sem import do Prisma de propósito: roda nos testes sem o client gerado.
 */
import { normalizeDescription } from './suggestions';

export interface ImportKey {
    /** AAAA-MM-DD */
    date: string;
    type: string;
    amount: number;
    description: string;
}

const key = (k: ImportKey) => `${k.date}|${k.type}|${Math.round(k.amount * 100)}|${normalizeDescription(k.description)}`;

/**
 * Para cada linha do extrato, true = importar. Uma linha igual a um lançamento que já existe
 * na conta (mesmo dia, tipo, valor e descrição) é pulada. Iguais repetidas contam uma a uma:
 * dois cafés de R$ 6 no mesmo dia, com um já lançado, importam só o segundo.
 */
export function importPlan(existing: ImportKey[], incoming: ImportKey[]): boolean[] {
    const available = new Map<string, number>();
    for (const e of existing) available.set(key(e), (available.get(key(e)) ?? 0) + 1);
    return incoming.map((row) => {
        const k = key(row);
        const left = available.get(k) ?? 0;
        if (left > 0) {
            available.set(k, left - 1);
            return false;
        }
        return true;
    });
}