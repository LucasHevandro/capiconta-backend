import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { CreateRecurrenceDto } from './create-recurrence.dto';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class UpdateRecurrenceDto extends PartialType(CreateRecurrenceDto, { skipNullProperties: false }) {
    @ApiPropertyOptional({ description: 'false encerra a conta fixa (para de aparecer nos meses)' })
    @IsOptionalNotNull()
    @IsBoolean()
    active?: boolean;
}