import { Transform } from 'class-transformer';

/**
 * Query string chega como texto: "false" viraria true com conversão implícita.
 * Lê o valor original; ausente continua undefined (filtro não aplicado).
 */
export const ToBoolean = () =>
    Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
        const value = obj[key];
        if (value === undefined || value === null || value === '') return undefined;
        return value === true || value === 'true' || value === '1';
    });