import { ValidateIf, type ValidationOptions } from 'class-validator';

/**
 * Como @IsOptional, mas só aceita a ausência do campo (undefined).
 * Com null, os outros decorators validam e recusam, com a mensagem do campo.
 * Use em campos opcionais que não podem ser apagados (ex.: paid, archived).
 */
export const IsOptionalNotNull = (options?: ValidationOptions) =>
    ValidateIf((_object, value) => value !== undefined, options);