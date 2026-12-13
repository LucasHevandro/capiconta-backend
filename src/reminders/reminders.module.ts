import { Module } from '@nestjs/common';
import { OverviewModule } from '../overview/overview.module';
import { ReportsModule } from '../reports/reports.module';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';

@Module({
    imports: [OverviewModule, ReportsModule],
    controllers: [RemindersController],
    providers: [RemindersService],
})
export class RemindersModule { }