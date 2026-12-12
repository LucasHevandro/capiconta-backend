import { ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsEnum,
    IsNumber,
    IsOptional,
    IsPositive,
    IsString,
    IsUUID,
    Matches,
    Max,
    MaxLength,
    MinLength,
} from 'class-validator';
import { FixedIncomeIndexer, PortfolioClass } from '../../generated/prisma/client';
import { DATE_REGEX } from '../../common/month';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

/** Campos do ativo que podem ser editados depois. */
export class InvestmentFieldsDto {
    @ApiPropertyOptional({ example: 'CDB Banco Inter' })
    @IsOptionalNotNull()
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    name?: string;

    @ApiPropertyOptional({ example: 'Banco Inter', description: 'Só renda fixa' })
    @IsOptional()
    @IsString()
    @MaxLength(60)
    issuer?: string | null;

    @ApiPropertyOptional({ enum: FixedIncomeIndexer, description: 'Só renda fixa' })
    @IsOptionalNotNull()
    @IsEnum(FixedIncomeIndexer)
    indexer?: FixedIncomeIndexer;

    @ApiPropertyOptional({
        example: 110,
        description: 'Só renda fixa. CDI: % do CDI (110). IPCA: taxa real a.a. (6.8). Prefixado: taxa a.a. (13.5)',
    })
    @IsOptionalNotNull()
    @IsNumber({ maxDecimalPlaces: 4 })
    @IsPositive()
    @Max(1000)
    rate?: number;

    @ApiPropertyOptional({ example: '2028-02-10', description: 'Só renda fixa' })
    @IsOptional()
    @Matches(DATE_REGEX, { message: 'maturityDate deve estar no formato AAAA-MM-DD' })
    maturityDate?: string | null;

    @ApiPropertyOptional({ description: 'Só renda fixa: LCI, LCA, CRI, CRA e debêntures incentivadas' })
    @IsOptionalNotNull()
    @IsBoolean()
    taxExempt?: boolean;

    @ApiPropertyOptional({
        enum: PortfolioClass,
        description: 'Classe na carteira ideal. null volta para a classe padrão do tipo',
    })
    @IsOptional()
    @IsEnum(PortfolioClass)
    portfolioClass?: PortfolioClass | null;

    @ApiPropertyOptional({ description: 'Meta para a qual a posição inteira conta' })
    @IsOptional()
    @IsUUID()
    goalId?: string | null;

    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(500)
    notes?: string | null;
}