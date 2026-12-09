import { BadRequestException } from '@nestjs/common';

export const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const TIME_ZONE = 'America/Sao_Paulo';

/** Hoje (AAAA-MM-DD) no fuso do Brasil, independente do fuso do servidor. */
export function todayDateOnly(): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

/** Mês atual (AAAA-MM) no fuso do Brasil. */
export function currentMonth(): string {
    return todayDateOnly().slice(0, 7);
}

/** Soma meses: ("2026-12", 1) → "2027-01" */
export function shiftMonth(month: string, delta: number): string {
    const [year, m] = month.split('-').map(Number);
    const date = new Date(Date.UTC(year, m - 1 + delta, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Soma meses a uma data, mantendo o dia: ("2027-01-31", 1) → "2027-02-28" */
export function shiftDate(date: string, delta: number): string {
    return dueDateFor(shiftMonth(date.slice(0, 7), delta), Number(date.slice(8, 10)));
}

/** Intervalo [início, fim) do mês, para filtrar colunas DATE. */
export function monthRange(month = currentMonth()) {
    const [year, m] = month.split('-').map(Number);
    return {
        month,
        start: new Date(Date.UTC(year, m - 1, 1)),
        end: new Date(Date.UTC(year, m, 1)),
    };
}

/** Vencimento no mês: dia 31 em fevereiro vira o último dia do mês. */
export function dueDateFor(month: string, dayOfMonth: number): string {
    const [year, m] = month.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, m, 0)).getUTCDate();
    const day = Math.min(dayOfMonth, lastDay);
    return `${month}-${String(day).padStart(2, '0')}`;
}

/** "2026-12-05" → Date em UTC, rejeitando datas que não existem (ex.: 2026-02-31). */
export function toDateOnly(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new BadRequestException(`Data inválida: ${value}`);
    }
    return date;
}

/** Date de coluna DATE → "AAAA-MM-DD". */
export function formatDateOnly(date: Date): string {
    return date.toISOString().slice(0, 10);
}

/** Meses de um AAAA-MM até outro: ("2026-12", "2027-03") → 3 */
export function monthsBetween(from: string, to: string): number {
    const [fy, fm] = from.split('-').map(Number);
    const [ty, tm] = to.split('-').map(Number);
    return ty * 12 + tm - (fy * 12 + fm);
}

/** Quantos dias tem o mês: "2028-02" → 29 */
export function daysInMonth(month: string): number {
    const [year, m] = month.split('-').map(Number);
    return new Date(Date.UTC(year, m, 0)).getUTCDate();
}