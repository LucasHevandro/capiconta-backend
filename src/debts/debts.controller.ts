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
    Put,
    Query,
    UseGuards,
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiConflictResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { DebtsService } from './debts.service';
import { CreateDebtDto } from './dto/create-debt.dto';
import { UpdateDebtDto } from './dto/update-debt.dto';
import { ListDebtsQueryDto, ReplaceInstallmentsDto } from './dto/debt-queries.dto';

@ApiTags('Dívidas')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('debts')
export class DebtsController {
    constructor(private debts: DebtsService) { }

    @Get()
    @ApiOperation({ summary: 'Listar dívidas com progresso, próxima parcela e resumo' })
    findAll(@CurrentUser('id') userId: string, @Query() query: ListDebtsQueryDto) {
        return this.debts.findAll(userId, query.includeClosed);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Detalhar dívida com cronograma e pagamentos' })
    findOne(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.debts.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Cadastrar dívida (cronograma opcional)' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateDebtDto) {
        return this.debts.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar dívida (ex.: taxa que mudou, saldo pelo extrato)' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateDebtDto,
    ) {
        return this.debts.update(userId, id, dto);
    }

    @Put(':id/installments')
    @ApiOperation({ summary: 'Substituir as parcelas ainda não pagas do cronograma' })
    replaceInstallments(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: ReplaceInstallmentsDto,
    ) {
        return this.debts.replaceInstallments(userId, id, dto.installments);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir dívida sem pagamentos' })
    @ApiConflictResponse({ description: 'Tem pagamentos ou foi renegociada' })
    remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.debts.remove(userId, id);
    }
}