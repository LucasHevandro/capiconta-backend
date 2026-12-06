import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateDebtDto } from './create-debt.dto';

/** O cronograma tem rota própria (PUT /debts/:id/installments). */
export class UpdateDebtDto extends PartialType(
    OmitType(CreateDebtDto, ['installments'] as const),
    { skipNullProperties: false },
) { }