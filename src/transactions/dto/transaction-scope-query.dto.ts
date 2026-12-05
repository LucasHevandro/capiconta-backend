import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export const TRANSACTION_SCOPES = ['one', 'group'] as const;
export type TransactionScope = (typeof TRANSACTION_SCOPES)[number];

export class TransactionScopeQueryDto {
    @ApiPropertyOptional({
        enum: TRANSACTION_SCOPES,
        default: 'one',
        description: 'group = aplica a todas as parcelas da compra',
    })
    @IsOptional()
    @IsIn(TRANSACTION_SCOPES)
    scope?: TransactionScope;
}