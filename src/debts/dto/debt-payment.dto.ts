import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsEnum,
    IsIn,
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
import { DebtKind, DebtPaymentKind } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';
import { CreateDebtDto } from './create-debt.dto';

/** Tipos que movem dinheiro. O ajuste de saldo é feito editando a dívida. */
const PAID_KINDS = [
    DebtPaymentKind.REGULAR,
    DebtPaymentKind.EXTRA,
    DebtPaymentKind.DOWN_PAYMENT,
    DebtPaymentKind.PAYOFF,
];

export class CreateDebtPaymentDto {
    @ApiProperty({ enum: PAID_KINDS, default: DebtPaymentKind.REGULAR })
    @IsIn(PAID_KINDS, { message: `kind deve ser um destes: ${PAID_KINDS.join(', ')}` })
    kind: DebtPaymentKind;

    @ApiPropertyOptional({ example: 620, description: 'Parcela: padrão = próxima parcela. Quitação: padrão = saldo' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount?: number;

    @ApiPropertyOptional({ example: 427.5, description: 'Juros pelo extrato. Padrão: saldo × taxa na parcela; 0 nos outros' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    interest?: number;

    @ApiPropertyOptional({ example: '2026-12-15', description: 'Padrão: hoje' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiPropertyOptional({ description: 'Padrão: conta padrão da dívida' })
    @IsOptional()
    @IsUUID()
    accountId?: string;
}

export class PaymentPreviewQueryDto {
    @ApiProperty({ enum: PAID_KINDS })
    @IsIn(PAID_KINDS, { message: `kind deve ser um destes: ${PAID_KINDS.join(', ')}` })
    kind: DebtPaymentKind;

    @ApiPropertyOptional()
    @IsOptional()
    @Type(() => Number)
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    amount?: number;

    @ApiPropertyOptional()
    @IsOptional()
    @Type(() => Number)
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    interest?: number;
}

export class DownPaymentDto {
    @ApiProperty({ example: 500 })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;

    @ApiPropertyOptional({ example: '2026-12-10', description: 'Padrão: hoje' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsUUID()
    accountId?: string;
}

/**
 * Dados do acordo novo. currentBalance = valor TOTAL do acordo (com a entrada);
 * a entrada, se houver, é registrada em seguida e abate esse total.
 */
export class RenegotiateDebtDto extends OmitType(CreateDebtDto, ['name', 'kind'] as const) {
    @ApiPropertyOptional({ example: 'Cartão Roxo (acordo)', description: 'Padrão: "<nome antigo> (acordo)"' })
    @IsOptional()
    @IsString()
    @MinLength(1)
    @MaxLength(80)
    name?: string;

    @ApiPropertyOptional({ enum: DebtKind, description: 'Padrão: o mesmo da dívida antiga' })
    @IsOptional()
    @IsEnum(DebtKind)
    kind?: DebtKind;

    @ApiPropertyOptional({ type: DownPaymentDto })
    @IsOptional()
    @ValidateNested()
    @Type(() => DownPaymentDto)
    downPayment?: DownPaymentDto;
}