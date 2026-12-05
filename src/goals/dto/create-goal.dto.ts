import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    MinLength,
} from 'class-validator';
import { DATE_REGEX } from '../../common/month';

export class CreateGoalDto {
    @ApiProperty({ example: 'Reserva de emergência' })
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    name: string;

    @ApiProperty({ example: 15000 })
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    targetAmount: number;

    @ApiPropertyOptional({ example: '2027-12-31', description: 'Quando quer chegar lá' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'targetDate deve estar no formato AAAA-MM-DD' })
    targetDate?: string | null;

    @ApiPropertyOptional({ example: '#0f5c46' })
    @IsOptional()
    @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color deve ser um hex como #0f5c46' })
    color?: string | null;

    @ApiPropertyOptional({
        description: 'Conta onde o dinheiro fica (ex.: poupança). Com ela, guardar/retirar vira transferência.',
    })
    @IsOptional()
    @IsUUID()
    accountId?: string | null;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(500)
    notes?: string | null;
}