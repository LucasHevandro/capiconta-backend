import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiConflictResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { TransactionsService } from './transactions.service';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { ImportTransactionsDto } from './dto/import-transactions.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import {
    ListTransactionsQueryDto,
    MonthQueryDto,
} from './dto/list-transactions-query.dto';
import { TransactionScopeQueryDto } from './dto/transaction-scope-query.dto';

@ApiTags('Lançamentos')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('transactions')
export class TransactionsController {
    constructor(private transactions: TransactionsService) { }

    @Get()
    @ApiOperation({ summary: 'Listar lançamentos do mês, com filtros e paginação' })
    findAll(
        @CurrentUser('id') userId: string,
        @Query() query: ListTransactionsQueryDto,
    ) {
        return this.transactions.findAll(userId, query);
    }

    // Antes de ':id'
    @Get('suggestions')
    @ApiOperation({ summary: 'Atalhos e histórico para o lançamento rápido (o que mais se repete)' })
    suggestions(@CurrentUser('id') userId: string) {
        return this.transactions.suggestions(userId);
    }

    // Precisa vir antes de ':id' para "summary" não ser lido como id
    @Get('summary')
    @ApiOperation({ summary: 'Entradas, saídas (pagas e a pagar) e resultado do mês' })
    summary(@CurrentUser('id') userId: string, @Query() query: MonthQueryDto) {
        return this.transactions.summary(userId, query.month);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Detalhar lançamento' })
    findOne(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.transactions.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Criar entrada, saída, transferência ou compra parcelada no cartão' })
    @ApiBadRequestResponse({ description: 'Conta/categoria inválida para o tipo' })
    create(
        @CurrentUser('id') userId: string,
        @Body() dto: CreateTransactionDto,
    ) {
        return this.transactions.create(userId, dto);
    }

    @Post('import')
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @ApiOperation({ summary: 'Importar extrato revisado (até 500 linhas); o que já existe na conta é pulado' })
    importStatement(@CurrentUser('id') userId: string, @Body() dto: ImportTransactionsDto) {
        return this.transactions.importStatement(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar lançamento (scope=group: descrição, categoria e notas em todas as parcelas)' })
    @ApiConflictResponse({ description: 'Pagamento de dívida: altere pela tela de Dívidas' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateTransactionDto,
        @Query() query: TransactionScopeQueryDto,
    ) {
        return this.transactions.update(userId, id, dto, query.scope);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir lançamento (scope=group: todas as parcelas)' })
    @ApiConflictResponse({ description: 'Pagamento de dívida: estorne pela tela de Dívidas' })
    remove(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Query() query: TransactionScopeQueryDto,
    ) {
        return this.transactions.remove(userId, id, query.scope);
    }
}