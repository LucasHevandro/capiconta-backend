import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsIn,
    IsNumber,
    IsString,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { AccountType } from '../../generated/prisma/client';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

/** Cartão de crédito é cadastrado em /cards */
export const MONEY_ACCOUNT_TYPES = [
    AccountType.CHECKING,
    AccountType.SAVINGS,
    AccountType.CASH,
    AccountType.WALLET,
] as const;

export class CreateAccountDto {
    @ApiProperty({ example: 'Conta corrente' })
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    name: string;

    @ApiPropertyOptional({ enum: MONEY_ACCOUNT_TYPES, default: AccountType.CHECKING })
    @IsOptionalNotNull()
    @IsIn(MONEY_ACCOUNT_TYPES, { message: 'Tipo inválido. Cartões são cadastrados em Cartões.' })
    type?: AccountType;

    @ApiPropertyOptional({
        example: 1500,
        description: 'Saldo da conta no dia em que você começou a usar o app',
    })
    @IsOptionalNotNull()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(-999_999_999)
    @Max(999_999_999)
    initialBalance?: number;
}