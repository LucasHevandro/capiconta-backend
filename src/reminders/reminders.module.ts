import { Module } from '@nestjs/common';
import { OverviewModule } from '../overview/overview.module';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';

@Module({
    imports: [OverviewModule],
    controllers: [RemindersController],
    providers: [RemindersService],
})
export class RemindersModule { }