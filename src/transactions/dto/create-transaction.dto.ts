import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsEnum,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    MinLength,
} from 'class-validator';
import { TransactionType } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';

export class CreateTransactionDto {
    @ApiProperty({ enum: TransactionType })
    @IsEnum(TransactionType)
    type: TransactionType;

    @ApiProperty({ example: 312.4, description: 'Sempre positivo; o tipo define o sinal' })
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

    @ApiPropertyOptional({ default: true, description: 'false = previsto, ainda não aconteceu' })
    @IsOptional()
    @IsBoolean()
    paid?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(500)
    notes?: string | null;

    @ApiProperty({ description: 'Conta de onde sai (ou onde entra) o dinheiro' })
    @IsUUID()
    accountId: string;

    @ApiPropertyOptional({ description: 'Obrigatória em TRANSFER' })
    @IsOptional()
    @IsUUID()
    destinationAccountId?: string | null;

    @ApiPropertyOptional({ description: 'Obrigatória em INCOME e EXPENSE' })
    @IsOptional()
    @IsUUID()
    categoryId?: string | null;
}