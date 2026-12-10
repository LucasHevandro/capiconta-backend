import { Module } from '@nestjs/common';
import { InvestmentsController } from './investments.controller';
import { InvestmentsService } from './investments.service';
import { AccountsModule } from '../accounts/accounts.module';

@Module({
    controllers: [InvestmentsController],
    providers: [InvestmentsService],
    exports: [InvestmentsService],
    imports: [AccountsModule],
})
export class InvestmentsModule { }