import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { RecurrencesModule } from '../recurrences/recurrences.module';
import { DebtsModule } from '../debts/debts.module';
import { ForecastController } from './forecast.controller';
import { ForecastService } from './forecast.service';

@Module({
  imports: [AccountsModule, RecurrencesModule, DebtsModule],
  controllers: [ForecastController],
  providers: [ForecastService],
})
export class ForecastModule { }