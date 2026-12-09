import { Module } from '@nestjs/common';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';
import { AccountsModule } from '../accounts/accounts.module';

@Module({
    controllers: [GoalsController],
    providers: [GoalsService],
    exports: [GoalsService],
    imports: [AccountsModule],
})
export class GoalsModule { }