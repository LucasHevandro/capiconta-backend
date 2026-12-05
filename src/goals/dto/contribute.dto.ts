import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsEnum,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
} from 'class-validator';
import { GoalContributionKind } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';

export class ContributeDto {
    @ApiProperty({ enum: GoalContributionKind, description: 'DEPOSIT guarda, WITHDRAW retira' })
    @IsEnum(GoalContributionKind)
    kind: GoalContributionKind;

    @ApiProperty({ example: 500 })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount: number;

    @ApiPropertyOptional({ example: '2026-12-05', description: 'Padrão: hoje' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiPropertyOptional({
        description:
            'Meta com conta ligada: a outra ponta da transferência (de onde sai ao guardar, para onde volta ao retirar)',
    })
    @IsOptional()
    @IsUUID()
    accountId?: string;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(200)
    note?: string | null;
}