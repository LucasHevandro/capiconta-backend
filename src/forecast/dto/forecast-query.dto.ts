import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { PAYOFF_STRATEGIES, type PayoffStrategy } from '../../debts/dto/payoff-plan.dto';

export class ForecastQueryDto {
    @ApiPropertyOptional({ default: 6, minimum: 1, maximum: 24 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(24)
    months?: number;

    @ApiPropertyOptional({ description: 'Gasto do dia a dia por mês. Padrão: média calculada' })
    @IsOptional()
    @Type(() => Number)
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    variableMonthly?: number;

    @ApiPropertyOptional({ default: 0, description: 'Extra mensal para as dívidas (plano de quitação)' })
    @IsOptional()
    @Type(() => Number)
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    debtExtra?: number;

    @ApiPropertyOptional({ enum: PAYOFF_STRATEGIES, default: 'AVALANCHE' })
    @IsOptional()
    @IsIn(PAYOFF_STRATEGIES)
    strategy?: PayoffStrategy;
}