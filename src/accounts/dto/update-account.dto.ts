import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CreateAccountDto } from './create-account.dto';

export class UpdateAccountDto extends PartialType(CreateAccountDto) {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptional()
    @IsBoolean()
    archived?: boolean;
}