import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { InvestmentKind } from '../../generated/prisma/client';

const MARKET_KINDS = [InvestmentKind.STOCK, InvestmentKind.REIT, InvestmentKind.ETF, InvestmentKind.CRYPTO] as const;

export class LookupQueryDto {
    @ApiProperty({ enum: MARKET_KINDS })
    @IsIn(MARKET_KINDS)
    kind: (typeof MARKET_KINDS)[number];

    @ApiProperty({ example: 'ITSA4', description: 'Código na B3 ou id da moeda na CoinGecko' })
    @IsString()
    @MinLength(1)
    @MaxLength(60)
    code: string;
}