import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { generateApiKey, hashApiKey, MAX_ACTIVE_KEYS, type ApiKeyScope } from './api-key';
import type { CreateApiKeyDto } from './dto/create-api-key.dto';

const PUBLIC_FIELDS = {
    id: true,
    name: true,
    prefix: true,
    scopes: true,
    lastUsedAt: true,
    revokedAt: true,
    createdAt: true,
} as const;

/** Usuário que a chave representa: o mesmo formato que o login normal põe em req.user */
export const API_KEY_USER = { id: true, name: true, email: true, avatarUrl: true } as const;

@Injectable()
export class ApiKeysService {
    private readonly logger = new Logger(ApiKeysService.name);

    constructor(private prisma: PrismaService) { }

    list(userId: string) {
        return this.prisma.apiKey.findMany({
            where: { userId },
            select: PUBLIC_FIELDS,
            orderBy: { createdAt: 'desc' },
        });
    }

    /** A chave volta só aqui, uma vez: depois só existe o hash. */
    async create(userId: string, dto: CreateApiKeyDto) {
        const active = await this.prisma.apiKey.count({ where: { userId, revokedAt: null } });
        if (active >= MAX_ACTIVE_KEYS) {
            throw new BadRequestException(`Limite de ${MAX_ACTIVE_KEYS} chaves ativas. Revogue uma que não usa mais.`);
        }
        const { key, hash, prefix } = generateApiKey();
        const created = await this.prisma.apiKey.create({
            data: { userId, name: dto.name, prefix, hash, scopes: [...dto.scopes].sort() },
            select: PUBLIC_FIELDS,
        });
        return { ...created, key };
    }

    async revoke(userId: string, id: string) {
        const result = await this.prisma.apiKey.updateMany({
            where: { id, userId, revokedAt: null },
            data: { revokedAt: new Date() },
        });
        if (result.count === 0) {
            const exists = await this.prisma.apiKey.count({ where: { id, userId } });
            if (!exists) throw new NotFoundException('Chave não encontrada');
        }
    }

    /** Chave do header → usuário e escopos; null se não existe ou foi revogada. */
    async authenticate(key: string) {
        const found = await this.prisma.apiKey.findUnique({
            where: { hash: hashApiKey(key) },
            select: { id: true, scopes: true, revokedAt: true, lastUsedAt: true, user: { select: API_KEY_USER } },
        });

        if (!found || found.revokedAt) return null;
        this.touch(found.id, found.lastUsedAt);
        return { user: found.user, apiKey: { id: found.id, scopes: found.scopes as ApiKeyScope[] } };
    }

    /** "Último uso" com precisão de minuto: não grava a cada requisição. */
    private touch(id: string, lastUsedAt: Date | null) {
        const now = new Date();
        if (lastUsedAt && now.getTime() - lastUsedAt.getTime() < 60_000) return;
        this.prisma.apiKey
            .update({ where: { id }, data: { lastUsedAt: now } })
            .catch((error: Error) => this.logger.warn(`Último uso da chave ${id} não gravado: ${error.message}`));
    }
}