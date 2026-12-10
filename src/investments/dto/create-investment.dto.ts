import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { InvestmentKind } from '../../generated/prisma/client';
import { InvestmentFieldsDto } from './investment-fields.dto';
import { OperationValuesDto } from './operation-values.dto';

/**
 * Cria o ativo já com a primeira compra/aplicação.
 * name é obrigatório aqui (o service confere); na edição é opcional.
 */
export class CreateInvestmentDto extends IntersectionType(InvestmentFieldsDto, OperationValuesDto) {
    @ApiProperty({ enum: InvestmentKind })
    @IsEnum(InvestmentKind)
    kind: InvestmentKind;

    @ApiPropertyOptional({
        example: 'ITSA4',
        description: 'Bolsa: código na B3 (ITSA4, MXRF11). Cripto: id da moeda na CoinGecko (bitcoin). Renda fixa: não informe',
    })
    @IsOptional()
    @IsString()
    @MaxLength(60)
    ticker?: string | null;
}