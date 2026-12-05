import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsEnum,
    IsOptional,
    IsString,
    Matches,
    MaxLength,
    MinLength,
} from 'class-validator';
import { CategoryKind } from '../../generated/prisma/client';

export class CreateCategoryDto {
    @ApiProperty({ example: 'Pet' })
    @IsString()
    @MinLength(1)
    @MaxLength(40)
    name: string;

    @ApiProperty({ enum: CategoryKind })
    @IsEnum(CategoryKind)
    kind: CategoryKind;

    @ApiPropertyOptional({ example: '#0F8F7A' })
    @IsOptional()
    @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color deve ser um hex como #0F8F7A' })
    color?: string;

    @ApiPropertyOptional({ example: 'paw-print' })
    @IsOptional()
    @IsString()
    @MaxLength(40)
    icon?: string;
}