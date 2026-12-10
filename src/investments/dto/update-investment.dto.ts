import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { InvestmentFieldsDto } from './investment-fields.dto';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

/** Tipo e código não mudam: para trocar, exclua e cadastre de novo. */
export class UpdateInvestmentDto extends InvestmentFieldsDto {
    @ApiPropertyOptional({ description: 'true arquiva, false reativa' })
    @IsOptionalNotNull()
    @IsBoolean()
    archived?: boolean;
}