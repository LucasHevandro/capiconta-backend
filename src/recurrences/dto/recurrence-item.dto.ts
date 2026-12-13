import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsEnum,
    IsNumber,
    IsOptional,
    IsString,
    IsUUID,
    Max,
    MaxLength,
    Min,
    MinLength,
} from 'class-validator';
import { PayslipItemKind, PayslipItemMode } from '../../generated/prisma/client';

/** Um provento ou desconto da composição do salário. */
export class RecurrenceItemDto {
    @ApiPropertyOptional({ description: 'Item que já existe (ao editar). Sem id, cria um novo.' })
    @IsOptional()
    @IsUUID()
    id?: string;

    @ApiProperty({ enum: PayslipItemKind })
    @IsEnum(PayslipItemKind, { message: 'kind deve ser EARNING ou DEDUCTION' })
    kind: PayslipItemKind;

    @ApiProperty({ enum: PayslipItemMode, description: 'INSS e IRRF: desconto calculado pela tabela sobre os proventos do mês' })
    @IsEnum(PayslipItemMode, { message: 'mode deve ser FIXED, PERCENT, VARIABLE, INSS ou IRRF' })
    mode: PayslipItemMode;

    @ApiProperty({ example: 'Plano de saúde' })
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    name: string;

    @ApiPropertyOptional({ example: 180, description: 'FIXED: o valor. VARIABLE: estimativa até haver holerites.' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    amount?: number | null;

    @ApiPropertyOptional({ example: 6, description: 'PERCENT: % dos proventos fixos (6 = 6%)' })
    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(100)
    percent?: number | null;

    @ApiPropertyOptional({ description: 'Desconto em folha que paga esta dívida (consignado)' })
    @IsOptional()
    @IsUUID()
    debtId?: string | null;

    @ApiPropertyOptional({ description: 'Provento fora da base do INSS e do IRRF (auxílio, reembolso, diária)' })
    @IsOptional()
    @IsBoolean()
    taxFree?: boolean;
}

/** Valor de um item no holerite do mês, ao receber. */
export class PayslipLineInputDto {
    @ApiProperty()
    @IsUUID()
    itemId: string;

    @ApiProperty({ example: 685.26 })
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(0)
    @Max(999_999_999)
    amount: number;
}