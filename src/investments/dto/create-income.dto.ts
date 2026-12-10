import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional, IsPositive, IsUUID, Matches, Max } from 'class-validator';
import { InvestmentIncomeKind } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';

export class CreateIncomeDto {
    @ApiProperty({ enum: InvestmentIncomeKind, description: 'Ações/ETFs: DIVIDEND ou JCP. FIIs: REIT_INCOME' })
    @IsEnum(InvestmentIncomeKind)
    kind: InvestmentIncomeKind;

    @ApiProperty({ example: 7.2, description: 'Valor que caiu na conta' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;

    @ApiPropertyOptional({ example: '2026-12-01', description: 'Padrão: hoje' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiProperty({ description: 'Conta onde o provento caiu' })
    @IsUUID()
    accountId: string;
}