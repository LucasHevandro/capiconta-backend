import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { InvestmentOperationKind } from '../../generated/prisma/client';
import { OperationValuesDto } from './operation-values.dto';

export class CreateOperationDto extends OperationValuesDto {
    @ApiProperty({ enum: InvestmentOperationKind, description: 'BUY compra/aplica, SELL vende/resgata' })
    @IsEnum(InvestmentOperationKind)
    kind: InvestmentOperationKind;
}