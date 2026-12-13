import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsIn,
    IsNumber,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    MinLength,
    ValidateNested,
} from 'class-validator';
import { DATE_REGEX } from '../../common/month';

/** Uma linha do extrato, já revisada na tela. */
export class ImportRowDto {
    @ApiProperty({ enum: ['INCOME', 'EXPENSE'] })
    @IsIn(['INCOME', 'EXPENSE'])
    type: 'INCOME' | 'EXPENSE';

    @ApiProperty({ example: 42.9, description: 'Sempre positivo; o tipo define o sinal' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;

    @ApiProperty({ example: 'Mercado Bom Preço' })
    @IsString()
    @MinLength(1)
    @MaxLength(120)
    description: string;

    @ApiProperty({ example: '2026-12-04' })
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date: string;

    @ApiProperty()
    @IsUUID()
    categoryId: string;
}

/** Extrato de uma conta (ou cartão): até 500 linhas por vez. */
export class ImportTransactionsDto {
    @ApiProperty({ description: 'Conta ou cartão do extrato' })
    @IsUUID()
    accountId: string;

    @ApiProperty({ type: [ImportRowDto] })
    @ArrayMinSize(1)
    @ArrayMaxSize(500)
    @ValidateNested({ each: true })
    @Type(() => ImportRowDto)
    rows: ImportRowDto[];
}