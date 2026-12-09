import { Module } from '@nestjs/common';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';
import { AccountsModule } from '../accounts/accounts.module';

@Module({
    controllers: [CardsController],
    providers: [CardsService],
    exports: [CardsService],
    imports: [AccountsModule],
})
export class CardsModule { }