import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, Matches, Max, Min, ValidateIf } from 'class-validator';
import { MONTH_REGEX } from '../../common/month';

export const BUDGET_SCOPES = ['default', 'month'] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];

export class SetBudgetDto {
    @ApiProperty({
        example: 1200,
        nullable: true,
        type: Number,
        description: 'Limite do mês. null = sem limite',
    })
    @ValidateIf((o: SetBudgetDto) => o.amount !== null)
    @IsNumber({ maxDecimalPlaces: 2 }, { message: 'amount deve ser um número ou null' })
    @Min(0)
    @Max(999_999_999)
    amount: number | null;

    @ApiPropertyOptional({ example: '2026-12', description: 'AAAA-MM. Padrão: mês atual' })
    @IsOptional()
    @Matches(MONTH_REGEX, { message: 'month deve estar no formato AAAA-MM' })
    month?: string;

    @ApiPropertyOptional({
        enum: BUDGET_SCOPES,
        default: 'default',
        description: 'default = vale deste mês em diante; month = só neste mês',
    })
    @IsOptional()
    @IsIn(BUDGET_SCOPES)
    scope?: BudgetScope;
}