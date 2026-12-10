import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export const PERFORMANCE_PERIODS = ['6M', '12M', 'ALL'] as const;
export type PerformancePeriod = (typeof PERFORMANCE_PERIODS)[number];

export class PerformanceQueryDto {
    @ApiPropertyOptional({ enum: PERFORMANCE_PERIODS, default: '12M' })
    @IsOptional()
    @IsIn(PERFORMANCE_PERIODS)
    period?: PerformancePeriod;
}