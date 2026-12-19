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
    ApiBearerAuth,
    ApiConflictResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ListAccountsQueryDto } from '../accounts/dto/list-accounts-query.dto';
import { CardsService } from './cards.service';
import { CreateCardDto } from './dto/create-card.dto';
import { UpdateCardDto } from './dto/update-card.dto';
import { PayInvoiceDto } from './dto/pay-invoice.dto';

@ApiTags('Cartões')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('cards')
export class CardsController {
    constructor(private cards: CardsService) { }

    @Get()
    @ApiOperation({ summary: 'Listar cartões com limite usado e fatura atual' })
    findAll(@CurrentUser('id') userId: string, @Query() query: ListAccountsQueryDto) {
        return this.cards.findAll(userId, query.includeArchived);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Detalhar cartão' })
    findOne(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.cards.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Cadastrar cartão' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateCardDto) {
        return this.cards.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar, arquivar ou reativar cartão' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateCardDto,
    ) {
        return this.cards.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir cartão sem compras' })
    @ApiConflictResponse({ description: 'Cartão em uso: arquive em vez de excluir' })
    remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.cards.remove(userId, id);
    }

    @Get(':id/invoices')
    @ApiOperation({ summary: 'Faturas do cartão (resumo)' })
    findInvoices(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.cards.findInvoices(userId, id);
    }

    @Get(':id/invoices/:month')
    @ApiOperation({ summary: 'Fatura com compras e pagamentos' })
    @ApiParam({ name: 'month', example: '2027-01', description: 'Mês do vencimento' })
    findInvoice(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('month') month: string,
    ) {
        return this.cards.findInvoice(userId, id, month);
    }

    @Post(':id/invoices/:month/pay')
    @ApiOperation({ summary: 'Pagar fatura (total ou parte). Para desfazer, exclua o lançamento.' })
    @ApiParam({ name: 'month', example: '2026-12' })
    pay(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('month') month: string,
        @Body() dto: PayInvoiceDto,
    ) {
        return this.cards.payInvoice(userId, id, month, dto);
    }
}