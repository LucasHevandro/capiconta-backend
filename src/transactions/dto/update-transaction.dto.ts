import { OmitType, PartialType } from '@nestjs/swagger';
import { CreateTransactionDto } from './create-transaction.dto';

/** Parcelamento só na criação; depois cada parcela é um lançamento. */
export class UpdateTransactionDto extends PartialType(
    OmitType(CreateTransactionDto, ['installments', 'paidInstallments'] as const),
    { skipNullProperties: false },
) { }