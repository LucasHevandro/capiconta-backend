import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { CreateCardDto } from './create-card.dto';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class UpdateCardDto extends PartialType(CreateCardDto, { skipNullProperties: false }) {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptionalNotNull()
    @IsBoolean()
    archived?: boolean;
}