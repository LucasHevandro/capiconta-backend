import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsNumber, Max, Min, ValidateNested } from 'class-validator';
import { PortfolioClass } from '../../generated/prisma/client';

export class TargetItemDto {
    @ApiProperty({ enum: PortfolioClass })
    @IsEnum(PortfolioClass)
    class: PortfolioClass;

    @ApiProperty({ example: 40, description: 'Quanto da carteira nesta classe, de 0 a 100' })
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(100)
    percent: number;
}

/** Carteira ideal inteira de uma vez. Os percentuais somam 100; lista vazia apaga a carteira ideal. */
export class UpdateTargetsDto {
    @ApiProperty({ type: [TargetItemDto] })
    @IsArray()
    @ArrayMaxSize(5)
    @ValidateNested({ each: true })
    @Type(() => TargetItemDto)
    targets: TargetItemDto[];
}