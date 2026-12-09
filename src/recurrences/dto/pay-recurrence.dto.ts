import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsNumber,
    IsOptional,
    IsPositive,
    IsUUID,
    Matches,
    Max,
    ValidateNested,
} from 'class-validator';
import { DATE_REGEX, MONTH_REGEX } from '../../common/month';
import { PayslipLineInputDto } from './recurrence-item.dto';

export class PayRecurrenceDto {
    @ApiProperty({ example: '2026-12', description: 'Mês que está sendo pago' })
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month: string;

    @ApiPropertyOptional({ example: 187.35, description: 'Padrão: valor esperado. No holerite, ignorado: vale o líquido.' })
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

    @ApiPropertyOptional({
        type: [PayslipLineInputDto],
        description: 'Holerite: valores do mês por item. Item que faltar usa o valor sugerido.',
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(40)
    @ValidateNested({ each: true })
    @Type(() => PayslipLineInputDto)
    lines?: PayslipLineInputDto[];
}

export class RequiredMonthQueryDto {
    @ApiProperty({ example: '2026-12' })
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month: string;
}