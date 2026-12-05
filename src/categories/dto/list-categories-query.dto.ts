import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { CategoryKind } from '../../generated/prisma/client';
import { ToBoolean } from '../../common/transformers/to-boolean';

export class ListCategoriesQueryDto {
    @ApiPropertyOptional({ enum: CategoryKind })
    @IsOptional()
    @IsEnum(CategoryKind)
    kind?: CategoryKind;

    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    includeArchived?: boolean;
}