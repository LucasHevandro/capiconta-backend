import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsBoolean,
    IsEnum,
    IsInt,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
} from 'class-validator';
import { TransactionType } from '../../generated/prisma/client';
import { MONTH_REGEX } from '../../common/month';
import { ToBoolean } from '../../common/transformers/to-boolean';

export class MonthQueryDto {
    @ApiPropertyOptional({ example: '2026-12', description: 'AAAA-MM. Padrão: mês atual' })
    @IsOptional()
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month?: string;
}

export class ListTransactionsQueryDto extends MonthQueryDto {
    @ApiPropertyOptional({ enum: TransactionType })
    @IsOptional()
    @IsEnum(TransactionType)
    type?: TransactionType;

    @ApiPropertyOptional()
    @IsOptional()
    @IsUUID()
    categoryId?: string;

    @ApiPropertyOptional({ description: 'Conta de origem ou de destino' })
    @IsOptional()
    @IsUUID()
    accountId?: string;

    @ApiPropertyOptional({ description: 'Busca na descrição' })
    @IsOptional()
    @IsString()
    @MaxLength(60)
    search?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    paid?: boolean;

    @ApiPropertyOptional({ default: 1 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    page?: number;

    @ApiPropertyOptional({ default: 50, maximum: 200 })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(200)
    limit?: number;
}