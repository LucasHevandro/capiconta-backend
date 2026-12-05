import { BadRequestException } from '@nestjs/common';

export const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Mês atual (AAAA-MM) no fuso do Brasil, independente do fuso do servidor. */
export function currentMonth(): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
    }).format(new Date());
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