import { Module } from '@nestjs/common';
import { InvestmentsController } from './investments.controller';
import { InvestmentsService } from './investments.service';
import { EconomicIndexesService } from './economic-indexes.service';
import { MarketQuotesService } from './market-quotes.service';
import { PortfolioService } from './portfolio.service';
import { AccountsModule } from '../accounts/accounts.module';

@Module({
    controllers: [InvestmentsController],
    providers: [InvestmentsService, EconomicIndexesService, MarketQuotesService, PortfolioService],
    exports: [InvestmentsService],
    imports: [AccountsModule],
})
export class InvestmentsModule { }