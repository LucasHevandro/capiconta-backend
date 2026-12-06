import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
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
    ValidateNested,
} from 'class-validator';
import { DebtKind } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class InstallmentInputDto {
    @ApiPropertyOptional({ example: 1, description: 'Padrão: ordem na lista' })
    @IsOptional()
    @IsInt()
    @Min(1)
    number?: number;

    @ApiProperty({ example: '2027-03-10' })
    @Matches(DATE_REGEX, { message: 'dueDate deve estar no formato AAAA-MM-DD' })
    dueDate: string;

    @ApiProperty({ example: 500 })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;
}

export class CreateDebtDto {
    @ApiProperty({ example: 'Empréstimo pessoal' })
    @IsString()
    @MinLength(1)
    @MaxLength(80)
    name: string;

    @ApiProperty({ enum: DebtKind })
    @IsEnum(DebtKind)
    kind: DebtKind;

    @ApiPropertyOptional({ example: 'Banco X' })
    @IsOptional()
    @IsString()
    @MaxLength(80)
    creditor?: string | null;

    @ApiProperty({ example: 9500, description: 'Quanto você deve hoje' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    currentBalance: number;

    @ApiPropertyOptional({ example: 12000, description: 'Valor de referência para o progresso. Padrão: saldo de hoje' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    originalAmount?: number;

    @ApiProperty({ example: 4.5, description: 'Juros ao mês, em % (4.5 = 4,5% a.m.)' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(100)
    monthlyRate: number;

    @ApiPropertyOptional({ example: 620, description: 'Parcela fixa ou pagamento mínimo. Opcional se houver cronograma' })
    @IsOptionalNotNull()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    installmentAmount?: number;

    @ApiPropertyOptional({ example: 24 })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(600)
    totalInstallments?: number | null;

    @ApiPropertyOptional({ example: 17 })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(600)
    remainingInstallments?: number | null;

    @ApiProperty({ example: 15, description: 'Dia do vencimento (1–31)' })
    @IsInt()
    @Min(1)
    @Max(31)
    dueDay: number;

    @ApiPropertyOptional({ example: '2026-06-15', description: 'Quando a dívida começou' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'startDate deve estar no formato AAAA-MM-DD' })
    startDate?: string | null;

    @ApiPropertyOptional({ example: '2027-03-15', description: 'Carência: data da 1ª parcela' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'firstDueDate deve estar no formato AAAA-MM-DD' })
    firstDueDate?: string | null;

    @ApiPropertyOptional({ example: 'Contrato 123456' })
    @IsOptional()
    @IsString()
    @MaxLength(1000)
    notes?: string | null;

    @ApiPropertyOptional({ description: 'Conta padrão para pagar' })
    @IsOptional()
    @IsUUID()
    accountId?: string | null;

    @ApiPropertyOptional({ description: 'Categoria dos pagamentos. Padrão: "Dívidas"' })
    @IsOptional()
    @IsUUID()
    categoryId?: string | null;

    @ApiPropertyOptional({
        type: [InstallmentInputDto],
        description: 'Cronograma opcional, só quando as parcelas têm valores ou datas diferentes',
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(600)
    @ValidateNested({ each: true })
    @Type(() => InstallmentInputDto)
    installments?: InstallmentInputDto[];
}