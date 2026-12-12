import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsEnum,
    IsIn,
    IsInt,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    Min,
    MinLength,
    ValidateIf,
    ValidateNested,
} from 'class-validator';
import { RecurrenceKind, TransactionType } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';
import { RecurrenceItemDto } from './recurrence-item.dto';

export class CreateRecurrenceDto {
    @ApiProperty({ enum: [TransactionType.INCOME, TransactionType.EXPENSE] })
    @IsIn([TransactionType.INCOME, TransactionType.EXPENSE], {
        message: 'type deve ser INCOME ou EXPENSE',
    })
    type: TransactionType;

    @ApiPropertyOptional({
        enum: RecurrenceKind,
        default: RecurrenceKind.SIMPLE,
        description: 'PAYSLIP: salário com holerite (só entrada). Não muda depois de criada.',
    })
    @IsOptionalNotNull()
    @IsEnum(RecurrenceKind, { message: 'kind deve ser SIMPLE ou PAYSLIP' })
    kind?: RecurrenceKind;

    @ApiProperty({ example: 'Aluguel' })
    @IsString()
    @MinLength(1)
    @MaxLength(120)
    description: string;

    @ApiPropertyOptional({
        example: 1500,
        description: 'Valor esperado por mês. Obrigatório na conta comum; no holerite é calculado pelos itens.',
    })
    @ValidateIf((o: CreateRecurrenceDto) => o.kind !== RecurrenceKind.PAYSLIP || o.amount !== undefined)
    @IsNumber({ maxDecimalPlaces: 2 })
    @IsPositive()
    @Max(999_999_999)
    amount?: number;

    @ApiPropertyOptional({
        default: false,
        description: 'Valor varia todo mês (energia, água): a previsão usa a média dos últimos 3',
    })
    @IsOptionalNotNull()
    @IsBoolean()
    variable?: boolean;

    @ApiProperty({ example: 10, description: 'Dia do vencimento (1–31)' })
    @IsInt()
    @Min(1)
    @Max(31)
    dayOfMonth: number;

    @ApiPropertyOptional({ example: '2026-12-01', description: 'Padrão: 1º dia do mês atual' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'startDate deve estar no formato AAAA-MM-DD' })
    startDate?: string;

    @ApiPropertyOptional({ example: '2027-11-30', description: 'Sem fim se vazio' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'endDate deve estar no formato AAAA-MM-DD' })
    endDate?: string | null;

    @ApiProperty()
    @IsUUID()
    accountId: string;

    @ApiProperty()
    @IsUUID()
    categoryId: string;

    @ApiPropertyOptional({
        type: [RecurrenceItemDto],
        description: 'Holerite: proventos e descontos, na ordem de exibição. Ao editar, substitui a lista.',
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(40)
    @ValidateNested({ each: true })
    @Type(() => RecurrenceItemDto)
    items?: RecurrenceItemDto[];

    @ApiPropertyOptional({ example: 1, default: 0, description: 'Holerite: dependentes no IRRF calculado pela tabela' })
    @IsOptionalNotNull()
    @IsInt()
    @Min(0)
    @Max(20)
    taxDependents?: number;
}