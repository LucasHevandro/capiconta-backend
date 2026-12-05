import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateCategoryDto } from './create-category.dto';

// O tipo (entrada/saída) não muda depois de criada: mudaria o sentido dos lançamentos antigos
export class UpdateCategoryDto extends PartialType(
    OmitType(CreateCategoryDto, ['kind'] as const),
) {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptional()
    @IsBoolean()
    archived?: boolean;
}