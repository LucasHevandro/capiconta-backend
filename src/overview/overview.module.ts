import { Module } from '@nestjs/common';
import { RecurrencesModule } from '../recurrences/recurrences.module';
import { CardsModule } from '../cards/cards.module';
import { DebtsModule } from '../debts/debts.module';
import { OverviewController } from './overview.controller';
import { OverviewService } from './overview.service';

@Module({
    imports: [RecurrencesModule, CardsModule, DebtsModule],
    controllers: [OverviewController],
    providers: [OverviewService],
    exports: [OverviewService],
})
export class OverviewModule { }