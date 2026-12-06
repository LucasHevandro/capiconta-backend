import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsEnum,
    IsInt,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { TransactionType } from '../../generated/prisma/client';
import { DATE_REGEX, MONTH_REGEX } from '../../common/month';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class CreateTransactionDto {
    @ApiProperty({ enum: TransactionType })
    @IsEnum(TransactionType)
    type: TransactionType;

    @ApiProperty({
        example: 312.4,
        description: 'Sempre positivo; o tipo define o sinal. Em compra parcelada, é o valor TOTAL.',
    })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;

    @ApiProperty({ example: 'Mercado Bom Preço' })
    @IsString()
    @MinLength(1)
    @MaxLength(120)
    description: string;

    @ApiProperty({ example: '2026-12-04', description: 'Em compra parcelada, a data da compra' })
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date: string;

    @ApiPropertyOptional({
        default: true,
        description: 'false = previsto, ainda não aconteceu. No cartão é sempre true.',
    })
    @IsOptionalNotNull()
    @IsBoolean()
    paid?: boolean;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(500)
    notes?: string | null;

    @ApiProperty({ description: 'Conta (ou cartão) de onde sai ou onde entra o dinheiro' })
    @IsUUID()
    accountId: string;

    @ApiPropertyOptional({ description: 'Obrigatória em TRANSFER. Para pagar fatura, use o cartão como destino.' })
    @IsOptional()
    @IsUUID()
    destinationAccountId?: string | null;

    @ApiPropertyOptional({ description: 'Obrigatória em INCOME e EXPENSE' })
    @IsOptional()
    @IsUUID()
    categoryId?: string | null;

    @ApiPropertyOptional({ example: 10, default: 1, description: 'Só compra no cartão' })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(72)
    installments?: number;

    @ApiPropertyOptional({
        example: 3,
        default: 0,
        description: 'Parcelas que já passaram antes de usar o app (não são criadas)',
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(71)
    paidInstallments?: number;

    @ApiPropertyOptional({
        example: '2027-01',
        description: 'Só cartão: força a fatura (mês do vencimento). Padrão: calculada pela data.',
    })
    @IsOptional()
    @Matches(MONTH_REGEX, { message: 'invoiceMonth deve estar no formato AAAA-MM' })
    invoiceMonth?: string | null;
}