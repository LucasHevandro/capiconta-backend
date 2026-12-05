import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateRecurrenceDto } from './create-recurrence.dto';

export class UpdateRecurrenceDto extends PartialType(CreateRecurrenceDto) {
    @ApiPropertyOptional({ description: 'false encerra a conta fixa (para de aparecer nos meses)' })
    @IsOptional()
    @IsBoolean()
    active?: boolean;
}