import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { PrismaModule } from './prisma/prisma.module';
import { EmailModule } from './email/email.module';
import { AuthModule } from './auth/auth.module';
import { AccountsModule } from './accounts/accounts.module';
import { CategoriesModule } from './categories/categories.module';
import { TransactionsModule } from './transactions/transactions.module';
import { RecurrencesModule } from './recurrences/recurrences.module';
import { DebtsModule } from './debts/debts.module';
import { ForecastModule } from './forecast/forecast.module';
import { CardsModule } from './cards/cards.module';
import { BudgetsModule } from './budgets/budgets.module';
import { GoalsModule } from './goals/goals.module';
import { OverviewModule } from './overview/overview.module';
import { HealthModule } from './health/health.module';
import { RemindersModule } from './reminders/reminders.module';
import { InvestmentsModule } from './investments/investments.module';
import { ReportsModule } from './reports/reports.module';
import { ApiKeysModule } from './api-keys/api-keys.module';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';
import { validateEnv } from './config/env.validation';
import { JwtGuard } from './auth/guards/jwt.guard';

@Module({
  imports: [
    SentryModule.forRoot(),
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env', validate: validateEnv }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    EmailModule,
    AuthModule,
    AccountsModule,
    CategoriesModule,
    TransactionsModule,
    RecurrencesModule,
    DebtsModule,
    ForecastModule,
    CardsModule,
    BudgetsModule,
    GoalsModule,
    OverviewModule,
    HealthModule,
    RemindersModule,
    InvestmentsModule,
    ReportsModule,
    ApiKeysModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtGuard },
    // Sentry antes dos outros filtros: registra só o erro inesperado (500); HttpException não
    { provide: APP_FILTER, useClass: SentryGlobalFilter },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule { }