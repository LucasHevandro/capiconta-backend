import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateCardDto } from './create-card.dto';

export class UpdateCardDto extends PartialType(CreateCardDto) {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptional()
    @IsBoolean()
    archived?: boolean;
}