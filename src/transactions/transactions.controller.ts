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
    UseGuards,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiConflictResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { TransactionsService } from './transactions.service';
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import {
    ListTransactionsQueryDto,
    MonthQueryDto,
} from './dto/list-transactions-query.dto';

@ApiTags('Lançamentos')
@ApiBearerAuth()
@UseGuards(JwtGuard)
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
    @ApiOperation({ summary: 'Criar entrada, saída ou transferência' })
    @ApiBadRequestResponse({ description: 'Conta/categoria inválida para o tipo' })
    create(
        @CurrentUser('id') userId: string,
        @Body() dto: CreateTransactionDto,
    ) {
        return this.transactions.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar lançamento' })
    @ApiConflictResponse({ description: 'Pagamento de dívida: altere pela tela de Dívidas' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateTransactionDto,
    ) {
        return this.transactions.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir lançamento' })
    @ApiConflictResponse({ description: 'Pagamento de dívida: estorne pela tela de Dívidas' })
    remove(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.transactions.remove(userId, id);
    }
}