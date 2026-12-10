import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsPositive, IsUUID, Matches, Max, Min } from 'class-validator';
import { DATE_REGEX } from '../../common/month';

/**
 * Valores de uma compra/venda (bolsa e cripto) ou aplicação/resgate (renda fixa).
 * - Renda fixa: informe amount (quanto saiu ou voltou para a conta).
 * - Bolsa e cripto: informe quantity e price (e fees, se houver); o valor é calculado.
 */
export class OperationValuesDto {
    @ApiProperty({ description: 'Conta de onde sai (compra) ou para onde volta (venda) o dinheiro' })
    @IsUUID()
    accountId: string;

    @ApiPropertyOptional({ example: '2026-12-09', description: 'Padrão: hoje' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiPropertyOptional({ example: 5000, description: 'Só renda fixa' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount?: number;

    @ApiPropertyOptional({ example: 100, description: 'Bolsa e cripto (até 8 casas)' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 8 })
    @IsPositive()
    @Max(999_999_999)
    quantity?: number;

    @ApiPropertyOptional({ example: 10.45, description: 'Bolsa e cripto: preço por unidade (até 8 casas)' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 8 })
    @IsPositive()
    @Max(999_999_999)
    price?: number;

    @ApiPropertyOptional({ example: 0, description: 'Bolsa e cripto: corretagem e emolumentos' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999)
    fees?: number;
}