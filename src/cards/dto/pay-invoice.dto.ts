import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsPositive, IsUUID, Matches, Max } from 'class-validator';
import { DATE_REGEX } from '../../common/month';

export class PayInvoiceDto {
    @ApiPropertyOptional({ example: 850.3, description: 'Padrão: o que falta pagar da fatura' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount?: number;

    @ApiPropertyOptional({ example: '2026-12-10', description: 'Padrão: hoje' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'date deve estar no formato AAAA-MM-DD' })
    date?: string;

    @ApiPropertyOptional({ description: 'Padrão: a conta de pagamento do cartão' })
    @IsOptional()
    @IsUUID()
    accountId?: string;
}