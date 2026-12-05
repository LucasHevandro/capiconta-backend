import {
    IsEmail,
    IsInt,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RegisterDto {
    @ApiProperty({ example: 'Lucas Hevandro' })
    @IsString()
    @MinLength(2)
    @MaxLength(100)
    name: string;

    @ApiProperty({ example: 'lucas@email.com' })
    @IsEmail()
    email: string;

    @ApiProperty({ example: 'MinhaSenh@123', minLength: 8 })
    @IsString()
    @MinLength(8)
    @MaxLength(64)
    password: string;

    @ApiPropertyOptional({
        example: 5,
        description: 'Dia em que recebe o salário (1–28)',
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(28)
    salaryDay?: number;
}