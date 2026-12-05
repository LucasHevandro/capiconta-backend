import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsIn,
    IsNumber,
    IsOptional,
    IsPositive,
    Matches,
    Max,
    Min,
    ValidateNested,
} from 'class-validator';
import { MONTH_REGEX } from '../../common/month';

export const PAYOFF_STRATEGIES = ['AVALANCHE', 'SNOWBALL'] as const;
export type PayoffStrategy = (typeof PAYOFF_STRATEGIES)[number];

export class LumpSumDto {
    @ApiProperty({ example: '2027-12', description: 'Mês em que o dinheiro entra' })
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month: string;

    @ApiProperty({ example: 3600, description: 'Ex.: 13º, PLR, restituição' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;
}

export class PayoffPlanDto {
    @ApiPropertyOptional({ enum: PAYOFF_STRATEGIES, default: 'AVALANCHE' })
    @IsOptional()
    @IsIn(PAYOFF_STRATEGIES)
    strategy?: PayoffStrategy;

    @ApiPropertyOptional({ example: 500, default: 0, description: 'Quanto a mais por mês, além das parcelas' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    extraMonthly?: number;

    @ApiPropertyOptional({ type: [LumpSumDto], description: 'Valores extras pontuais' })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(60)
    @ValidateNested({ each: true })
    @Type(() => LumpSumDto)
    lumpSums?: LumpSumDto[];
}