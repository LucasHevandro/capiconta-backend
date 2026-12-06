import 'reflect-metadata';
import { IsBoolean, IsOptional, IsString, validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { IsOptionalNotNull } from './is-optional-not-null';

class Example {
    @IsOptionalNotNull()
    @IsBoolean()
    paid?: boolean;

    @IsOptional()
    @IsString()
    notes?: string | null;
}

const errorsFor = (body: object) =>
    validateSync(plainToInstance(Example, body)).map((e) => e.property);

describe('IsOptionalNotNull', () => {
    it('aceita o campo ausente', () => {
        expect(errorsFor({})).toEqual([]);
    });

    it('valida o valor quando vem preenchido', () => {
        expect(errorsFor({ paid: true })).toEqual([]);
        expect(errorsFor({ paid: 'sim' })).toEqual(['paid']);
    });

    it('recusa null (diferente do @IsOptional)', () => {
        expect(errorsFor({ paid: null })).toEqual(['paid']);
    });

    it('@IsOptional continua aceitando null para campos que podem ser apagados', () => {
        expect(errorsFor({ notes: null })).toEqual([]);
    });
});