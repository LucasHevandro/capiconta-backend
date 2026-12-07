import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService
    extends PrismaClient
    implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(PrismaService.name);

    constructor(config: ConfigService) {
        // O adapter cria e é dono do pool: no $disconnect ele espera as consultas em
        // andamento e fecha as conexões. Com um Pool criado aqui fora, o adapter não o
        // fechava, e as conexões eram cortadas quando o processo morria.
        const adapter = new PrismaPg({
            connectionString: config.getOrThrow<string>('DATABASE_URL'),
        });
        super({ adapter });
    }

    async onModuleInit() {
        await this.$connect();
    }

    // Roda no SIGTERM/SIGINT graças ao app.enableShutdownHooks() do main.ts
    async onModuleDestroy() {
        await this.$disconnect();
        this.logger.log('Conexões com o banco encerradas.');
    }
}