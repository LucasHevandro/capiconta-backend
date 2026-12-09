import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { CategoriesModule } from '../categories/categories.module';
import { DebtsController } from './debts.controller';
import { DebtsService } from './debts.service';
import { DebtPaymentsController } from './debt-payments.controller';
import { DebtPaymentsService } from './debt-payments.service';
import { PayoffPlanService } from './payoff-plan.service';

@Module({
  imports: [AccountsModule, CategoriesModule],
  controllers: [DebtsController, DebtPaymentsController],
  providers: [DebtsService, DebtPaymentsService, PayoffPlanService],
  exports: [DebtsService, DebtPaymentsService, PayoffPlanService],
})
export class DebtsModule { }