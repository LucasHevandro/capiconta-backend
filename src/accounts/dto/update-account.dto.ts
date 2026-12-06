import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { CreateAccountDto } from './create-account.dto';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class UpdateAccountDto extends PartialType(CreateAccountDto, { skipNullProperties: false }) {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptionalNotNull()
    @IsBoolean()
    archived?: boolean;
}