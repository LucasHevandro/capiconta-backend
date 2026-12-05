import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsEnum,
    IsNumber,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { AccountType } from '../../generated/prisma/client';

export class CreateAccountDto {
    @ApiProperty({ example: 'Conta corrente' })
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    name: string;

    @ApiPropertyOptional({ enum: AccountType, default: AccountType.CHECKING })
    @IsOptional()
    @IsEnum(AccountType)
    type?: AccountType;

    @ApiPropertyOptional({
        example: 1500,
        description: 'Saldo da conta no dia em que você começou a usar o app',
    })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(-999_999_999)
    @Max(999_999_999)
    initialBalance?: number;
}