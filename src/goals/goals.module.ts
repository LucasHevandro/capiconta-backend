import { Module } from '@nestjs/common';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';
import { AccountsModule } from '../accounts/accounts.module';
import { InvestmentsModule } from '../investments/investments.module';

@Module({
    controllers: [GoalsController],
    providers: [GoalsService],
    exports: [GoalsService],
    imports: [AccountsModule, InvestmentsModule],
})
export class GoalsModule { }