import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { TransactionType } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class CreateRecurrenceDto {
    @ApiProperty({ enum: [TransactionType.INCOME, TransactionType.EXPENSE] })
    @IsIn([TransactionType.INCOME, TransactionType.EXPENSE], {
        message: 'type deve ser INCOME ou EXPENSE',
    })
    type: TransactionType;

    @ApiProperty({ example: 'Aluguel' })
    @IsString()
    @MinLength(1)
    @MaxLength(120)
    description: string;

    @ApiProperty({ example: 1500, description: 'Valor esperado por mês' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;

    @ApiPropertyOptional({
        default: false,
        description: 'Valor varia todo mês (energia, água): a previsão usa a média dos últimos 3',
    })
    @IsOptionalNotNull()
    @IsBoolean()
    variable?: boolean;

    @ApiProperty({ example: 10, description: 'Dia do vencimento (1–31)' })
    @IsInt()
    @Min(1)
    @Max(31)
    dayOfMonth: number;

    @ApiPropertyOptional({ example: '2026-12-01', description: 'Padrão: 1º dia do mês atual' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'startDate deve estar no formato AAAA-MM-DD' })
    startDate?: string;

    @ApiPropertyOptional({ example: '2027-11-30', description: 'Sem fim se vazio' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'endDate deve estar no formato AAAA-MM-DD' })
    endDate?: string | null;

    @ApiProperty()
    @IsUUID()
    accountId: string;

    @ApiProperty()
    @IsUUID()
    categoryId: string;
}