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
    ApiTags,
} from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { MonthQueryDto } from '../transactions/dto/list-transactions-query.dto';
import { RecurrencesService } from './recurrences.service';
import { CreateRecurrenceDto } from './dto/create-recurrence.dto';
import { UpdateRecurrenceDto } from './dto/update-recurrence.dto';
import { PayRecurrenceDto, RequiredMonthQueryDto } from './dto/pay-recurrence.dto';

@ApiTags('Contas fixas')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('recurrences')
export class RecurrencesController {
    constructor(private recurrences: RecurrencesService) { }

    @Get()
    @ApiOperation({ summary: 'Contas fixas com a situação no mês e resumo' })
    findAll(@CurrentUser('id') userId: string, @Query() query: MonthQueryDto) {
        return this.recurrences.findAll(userId, query.month);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Detalhar conta fixa (situação no mês informado)' })
    findOne(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Query() query: MonthQueryDto,
    ) {
        return this.recurrences.findOne(userId, id, query.month);
    }

    @Post()
    @ApiOperation({ summary: 'Criar conta fixa' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateRecurrenceDto) {
        return this.recurrences.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar ou encerrar conta fixa' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateRecurrenceDto,
    ) {
        return this.recurrences.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir conta fixa (lançamentos pagos continuam)' })
    remove(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.recurrences.remove(userId, id);
    }

    @Post(':id/pay')
    @ApiOperation({ summary: 'Marcar como paga/recebida no mês (cria o lançamento)' })
    @ApiConflictResponse({ description: 'Já marcada neste mês' })
    pay(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: PayRecurrenceDto,
    ) {
        return this.recurrences.pay(userId, id, dto);
    }

    @Delete(':id/pay')
    @ApiOperation({ summary: 'Desmarcar no mês (apaga o lançamento)' })
    unpay(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Query() query: RequiredMonthQueryDto,
    ) {
        return this.recurrences.unpay(userId, id, query.month);
    }
}