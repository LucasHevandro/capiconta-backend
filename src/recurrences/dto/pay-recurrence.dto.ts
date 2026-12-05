import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsNumber,
    IsOptional,
    IsPositive,
    IsUUID,
    Matches,
    Max,
} from 'class-validator';
import { DATE_REGEX, MONTH_REGEX } from '../../common/month';

export class PayRecurrenceDto {
    @ApiProperty({ example: '2026-12', description: 'Mês que está sendo pago' })
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month: string;

    @ApiPropertyOptional({ example: 187.35, description: 'Padrão: valor esperado' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount?: number;

    @ApiPropertyOptional({ example: '2026-12-10', description: 'Padrão: hoje (mês atual) ou o vencimento' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiPropertyOptional({ description: 'Padrão: conta da conta fixa' })
    @IsOptional()
    @IsUUID()
    accountId?: string;
}

export class RequiredMonthQueryDto {
    @ApiProperty({ example: '2026-12' })
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month: string;
}