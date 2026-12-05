import { Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/categories.module';
import { RecurrencesModule } from '../recurrences/recurrences.module';
import { BudgetsController } from './budgets.controller';
import { BudgetsService } from './budgets.service';

@Module({
    imports: [CategoriesModule, RecurrencesModule],
    controllers: [BudgetsController],
    providers: [BudgetsService],
})
export class BudgetsModule { }