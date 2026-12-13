import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class MonthsQueryDto {
    @ApiPropertyOptional({ default: 12, minimum: 2, maximum: 24, description: 'Quantos meses, terminando no atual' })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(2)
    @Max(24)
    months?: number;
}

export class YearQueryDto {
    @ApiPropertyOptional({ example: 2026, description: 'Padrão: o ano atual' })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(2000)
    @Max(2100)
    year?: number;
}