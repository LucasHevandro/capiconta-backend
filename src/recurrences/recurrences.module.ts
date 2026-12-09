import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { CategoriesModule } from '../categories/categories.module';
import { DebtsModule } from '../debts/debts.module';
import { RecurrencesController } from './recurrences.controller';
import { RecurrencesService } from './recurrences.service';

@Module({
  imports: [AccountsModule, CategoriesModule, DebtsModule],
  controllers: [RecurrencesController],
  providers: [RecurrencesService],
  exports: [RecurrencesService],
})
export class RecurrencesModule { }