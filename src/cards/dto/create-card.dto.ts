import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsInt,
    IsNumber,
    IsOptional,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';

export class CreateCardDto {
    @ApiProperty({ example: 'Nubank' })
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    name: string;

    @ApiProperty({ example: 5000 })
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    creditLimit: number;

    @ApiProperty({ example: 3, description: 'Dia em que a fatura fecha' })
    @IsInt()
    @Min(1)
    @Max(31)
    closingDay: number;

    @ApiProperty({ example: 10, description: 'Dia em que a fatura vence' })
    @IsInt()
    @Min(1)
    @Max(31)
    dueDay: number;

    @ApiPropertyOptional({ description: 'Conta que costuma pagar a fatura' })
    @IsOptional()
    @IsUUID()
    paymentAccountId?: string | null;

    @ApiPropertyOptional({ example: '#8a05be' })
    @IsOptional()
    @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color deve ser um hex como #8a05be' })
    color?: string | null;
}