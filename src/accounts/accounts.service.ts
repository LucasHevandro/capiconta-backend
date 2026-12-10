import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
    AccountType,
    Prisma,
    TransactionType,
    type Account,
} from '../generated/prisma/client';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';

const ZERO = new Prisma.Decimal(0);

@Injectable()
export class AccountsService {
    constructor(private prisma: PrismaService) { }

    /** Inclui cartões (type CREDIT_CARD, saldo negativo = quanto se deve). */
    async findAll(userId: string, includeArchived = false) {
        const accounts = await this.prisma.account.findMany({
            where: { userId, ...(includeArchived ? {} : { archived: false }) },
            orderBy: [{ archived: 'asc' }, { createdAt: 'asc' }],
        });

        const movements = await this.movementsByAccount(
            userId,
            accounts.map((a) => a.id),
        );

        return accounts.map((a) => this.toResponse(a, movements.get(a.id)));
    }

    async findOne(userId: string, id: string) {
        const account = await this.findOwned(userId, id);
        const movements = await this.movementsByAccount(userId, [id]);
        return this.toResponse(account, movements.get(id));
    }

    async create(userId: string, dto: CreateAccountDto) {
        const account = await this.prisma.account.create({
            data: {
                userId,
                name: dto.name.trim(),
                type: dto.type,
                initialBalance: dto.initialBalance ?? 0,
            },
        });
        return this.toResponse(account);
    }

    async update(userId: string, id: string, dto: UpdateAccountDto) {
        const account = await this.findOwned(userId, id);
        this.assertNotCard(account);
        if (account.type === AccountType.INVESTMENT) {
            if (dto.type !== undefined && dto.type !== account.type) {
                throw new BadRequestException('A conta de investimentos não muda de tipo.');
            }
            if (dto.initialBalance !== undefined && !account.initialBalance.equals(dto.initialBalance)) {
                throw new BadRequestException('O saldo da conta de investimentos vem das aplicações e resgates.');
            }
        }

        if (dto.archived === true && !account.archived) {
            const active = await this.prisma.account.count({
                where: {
                    userId,
                    archived: false,
                    type: { notIn: [AccountType.CREDIT_CARD, AccountType.INVESTMENT] },
                },
            });
            if (active <= 1) {
                throw new BadRequestException(
                    'Você precisa de pelo menos uma conta ativa.',
                );
            }
        }

        await this.prisma.account.update({
            where: { id },
            data: {
                name: dto.name?.trim(),
                type: dto.type,
                initialBalance: dto.initialBalance,
                archived: dto.archived,
            },
        });

        return this.findOne(userId, id);
    }

    async remove(userId: string, id: string) {
        const account = await this.findOwned(userId, id);
        this.assertNotCard(account);

        const [transactions, recurrences] = await Promise.all([
            this.prisma.transaction.count({
                where: { OR: [{ accountId: id }, { destinationAccountId: id }] },
            }),
            this.prisma.recurrence.count({ where: { accountId: id } }),
        ]);

        if (transactions + recurrences > 0) {
            throw new ConflictException(
                'Esta conta já tem lançamentos ou contas fixas. Arquive em vez de excluir.',
            );
        }

        await this.prisma.account.delete({ where: { id } });
    }

    /** Busca a conta (ou cartão) garantindo que pertence ao usuário (404 se não). */
    async findOwned(userId: string, id: string) {
        const account = await this.prisma.account.findFirst({
            where: { id, userId },
        });
        if (!account) throw new NotFoundException('Conta não encontrada');
        return account;
    }

    async findUsable(
        userId: string,
        id: string,
        options: { previous?: string | null; cardMessage?: string } = {},
    ) {
        const account = await this.findOwned(userId, id);
        if (options.cardMessage && account.type === AccountType.CREDIT_CARD) {
            throw new BadRequestException(options.cardMessage);
        }
        if (account.archived && id !== options.previous) {
            throw new BadRequestException(`A conta "${account.name}" está arquivada.`);
        }
        return account;
    }

    private assertNotCard(account: Account) {
        if (account.type === AccountType.CREDIT_CARD) {
            throw new BadRequestException('Cartões são editados na tela de Cartões.');
        }
    }

    /**
     * Soma das movimentações pagas por conta:
     * + entradas, − saídas, − transferências que saem, + transferências que chegam.
     */
    private async movementsByAccount(userId: string, accountIds: string[]) {
        const result = new Map<string, Prisma.Decimal>();
        if (accountIds.length === 0) return result;

        const [byType, received] = await Promise.all([
            this.prisma.transaction.groupBy({
                by: ['accountId', 'type'],
                where: { userId, paid: true, accountId: { in: accountIds } },
                _sum: { amount: true },
            }),
            this.prisma.transaction.groupBy({
                by: ['destinationAccountId'],
                where: {
                    userId,
                    paid: true,
                    type: TransactionType.TRANSFER,
                    destinationAccountId: { in: accountIds },
                },
                _sum: { amount: true },
            }),
        ]);

        for (const row of byType) {
            const amount = row._sum.amount ?? ZERO;
            const current = result.get(row.accountId) ?? ZERO;
            result.set(
                row.accountId,
                row.type === TransactionType.INCOME
                    ? current.plus(amount)
                    : current.minus(amount),
            );
        }

        for (const row of received) {
            if (!row.destinationAccountId) continue;
            const current = result.get(row.destinationAccountId) ?? ZERO;
            result.set(
                row.destinationAccountId,
                current.plus(row._sum.amount ?? ZERO),
            );
        }

        return result;
    }

    private toResponse(account: Account, movements: Prisma.Decimal = ZERO) {
        return {
            id: account.id,
            name: account.name,
            type: account.type,
            archived: account.archived,
            initialBalance: account.initialBalance.toFixed(2),
            balance: account.initialBalance.plus(movements).toFixed(2),
            createdAt: account.createdAt,
        };
    }
}