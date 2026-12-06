import { ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { CreateCategoryDto } from './create-category.dto';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

// O tipo (entrada/saída) não muda depois de criada: mudaria o sentido dos lançamentos antigos
export class UpdateCategoryDto extends PartialType(
    OmitType(CreateCategoryDto, ['kind'] as const),
    { skipNullProperties: false },
) {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptionalNotNull()
    @IsBoolean()
    archived?: boolean;
}