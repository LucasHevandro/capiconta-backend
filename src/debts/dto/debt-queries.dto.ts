import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsOptional,
    ValidateNested,
} from 'class-validator';
import { ToBoolean } from '../../common/transformers/to-boolean';
import { InstallmentInputDto } from './create-debt.dto';

export class ListDebtsQueryDto {
    @ApiPropertyOptional({ default: false, description: 'Inclui quitadas e renegociadas' })
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    includeClosed?: boolean;
}

export class ReplaceInstallmentsDto {
    @ApiProperty({
        type: [InstallmentInputDto],
        description: 'Novas parcelas não pagas. Lista vazia remove o cronograma pendente.',
    })
    @IsArray()
    @ArrayMaxSize(600)
    @ValidateNested({ each: true })
    @Type(() => InstallmentInputDto)
    installments: InstallmentInputDto[];
}