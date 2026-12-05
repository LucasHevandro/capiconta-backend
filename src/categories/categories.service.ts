import {
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CategoryKind } from '../generated/prisma/client';
import { isUniqueViolation } from '../common/prisma-errors';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

const CATEGORY_SELECT = {
    id: true,
    name: true,
    kind: true,
    color: true,
    icon: true,
    archived: true,
    createdAt: true,
    _count: { select: { transactions: true } },
} as const;

@Injectable()
export class CategoriesService {
    constructor(private prisma: PrismaService) { }

    async findAll(userId: string, kind?: CategoryKind, includeArchived = false) {
        const categories = await this.prisma.category.findMany({
            where: {
                userId,
                kind,
                ...(includeArchived ? {} : { archived: false }),
            },
            orderBy: [{ kind: 'asc' }, { name: 'asc' }],
            select: CATEGORY_SELECT,
        });
        return categories.map((c) => this.toResponse(c));
    }

    async findOne(userId: string, id: string) {
        const category = await this.prisma.category.findFirst({
            where: { id, userId },
            select: CATEGORY_SELECT,
        });
        if (!category) throw new NotFoundException('Categoria não encontrada');
        return this.toResponse(category);
    }

    async create(userId: string, dto: CreateCategoryDto) {
        try {
            const category = await this.prisma.category.create({
                data: {
                    userId,
                    name: dto.name.trim(),
                    kind: dto.kind,
                    color: dto.color,
                    icon: dto.icon,
                },
                select: CATEGORY_SELECT,
            });
            return this.toResponse(category);
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw new ConflictException('Você já tem uma categoria com esse nome');
            }
            throw error;
        }
    }

    async update(userId: string, id: string, dto: UpdateCategoryDto) {
        await this.findOwned(userId, id);

        try {
            const category = await this.prisma.category.update({
                where: { id },
                data: {
                    name: dto.name?.trim(),
                    color: dto.color,
                    icon: dto.icon,
                    archived: dto.archived,
                },
                select: CATEGORY_SELECT,
            });
            return this.toResponse(category);
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw new ConflictException('Você já tem uma categoria com esse nome');
            }
            throw error;
        }
    }

    async remove(userId: string, id: string) {
        await this.findOwned(userId, id);

        const [transactions, recurrences] = await Promise.all([
            this.prisma.transaction.count({ where: { categoryId: id } }),
            this.prisma.recurrence.count({ where: { categoryId: id } }),
        ]);

        if (transactions + recurrences > 0) {
            throw new ConflictException(
                'Esta categoria já foi usada em lançamentos. Arquive em vez de excluir.',
            );
        }

        await this.prisma.category.delete({ where: { id } });
    }

    /** Busca a categoria garantindo que pertence ao usuário (404 se não). */
    async findOwned(userId: string, id: string) {
        const category = await this.prisma.category.findFirst({
            where: { id, userId },
        });
        if (!category) throw new NotFoundException('Categoria não encontrada');
        return category;
    }

    private toResponse(category: {
        id: string;
        name: string;
        kind: CategoryKind;
        color: string | null;
        icon: string | null;
        archived: boolean;
        createdAt: Date;
        _count: { transactions: number };
    }) {
        const { _count, ...rest } = category;
        return { ...rest, transactionCount: _count.transactions };
    }
}