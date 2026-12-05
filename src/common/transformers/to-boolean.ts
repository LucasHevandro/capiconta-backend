import { Transform } from 'class-transformer';

/**
 * Query string chega como texto: "false" viraria true com conversão implícita.
 * Lê o valor original e só aceita "true"/"1" como verdadeiro.
 */
export const ToBoolean = () =>
    Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => {
        const value = obj[key];
        return value === true || value === 'true' || value === '1';
    });