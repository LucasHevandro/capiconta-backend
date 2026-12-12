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
} from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ListAccountsQueryDto } from '../accounts/dto/list-accounts-query.dto';
import { InvestmentsService } from './investments.service';
import { CreateInvestmentDto } from './dto/create-investment.dto';
import { UpdateInvestmentDto } from './dto/update-investment.dto';
import { CreateOperationDto } from './dto/create-operation.dto';
import { LookupQueryDto } from './dto/lookup-query.dto';
import { CreateIncomeDto } from './dto/create-income.dto';
import { PortfolioService } from './portfolio.service';
import { PerformanceService } from './performance.service';
import { PerformanceQueryDto } from './dto/performance-query.dto';
import { UpdateTargetsDto } from './dto/update-targets.dto';
import { EconomicIndexesService } from './economic-indexes.service';
import { POUPANCA_MONTHLY, poupancaAnnual } from './rates';

@ApiTags('Investimentos')
@ApiBearerAuth()
@Controller('investments')
export class InvestmentsController {
    constructor(
        private investments: InvestmentsService,
        private portfolio: PortfolioService,
        private performance: PerformanceService,
        private indexes: EconomicIndexesService,
    ) { }

    @Get()
    @ApiOperation({ summary: 'Listar investimentos com a posição de cada um' })
    findAll(@CurrentUser('id') userId: string, @Query() query: ListAccountsQueryDto) {
        return this.investments.findAll(userId, query.includeArchived);
    }

    // Antes de ':id'
    @Get('summary')
    @ApiOperation({ summary: 'Resumo da carteira: total, alocação por tipo e proventos de 12 meses' })
    summary(@CurrentUser('id') userId: string) {
        return this.portfolio.summary(userId);
    }

    @Put('targets')
    @ApiOperation({ summary: 'Definir a carteira ideal: percentual de cada classe (soma 100; vazia apaga)' })
    updateTargets(@CurrentUser('id') userId: string, @Body() dto: UpdateTargetsDto) {
        return this.portfolio.updateTargets(userId, dto);
    }

    @Get('performance')
    @ApiOperation({ summary: 'Rentabilidade acumulada da carteira contra o CDI (das fotos diárias)' })
    performanceChart(@CurrentUser('id') userId: string, @Query() query: PerformanceQueryDto) {
        return this.performance.performance(userId, query.period);
    }

    @Get('rates')
    @ApiOperation({ summary: 'Taxas de referência dos simuladores: CDI de hoje (anualizado) e poupança' })
    async rates() {
        const cdi = await this.indexes.latestCdi();
        return {
            // null se o Banco Central estiver fora e não houver nada guardado
            cdi: cdi && { date: cdi.date, annual: cdi.annual.toFixed(2) },
            poupanca: { monthly: POUPANCA_MONTHLY.toFixed(2), annual: poupancaAnnual().toFixed(2), plusTr: true },
        };
    }

    @Get('lookup')
    @ApiOperation({ summary: 'Busca um código (B3 ou CoinGecko): nome e cotação' })
    @ApiNotFoundResponse({ description: 'Código não existe' })
    lookup(@Query() query: LookupQueryDto) {
        return this.investments.lookup(query);
    }

    @Get('coins')
    @ApiOperation({ summary: 'Moedas sugeridas para cripto' })
    coins() {
        return this.investments.coins();
    }

    @Get(':id')
    @ApiOperation({ summary: 'Investimento com o histórico de operações' })
    findOne(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.investments.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Cadastrar investimento já com a primeira compra ou aplicação' })
    @ApiConflictResponse({ description: 'Já existe esse código na carteira' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateInvestmentDto) {
        return this.investments.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar, ligar a uma meta, arquivar ou reativar' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateInvestmentDto,
    ) {
        return this.investments.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir investimento e desfazer as transferências das operações' })
    remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.investments.remove(userId, id);
    }

    @Post(':id/operations')
    @ApiOperation({ summary: 'Comprar/aplicar ou vender/resgatar' })
    addOperation(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: CreateOperationDto,
    ) {
        return this.investments.addOperation(userId, id, dto);
    }

    @Delete(':id/operations/:operationId')
    @ApiOperation({ summary: 'Desfazer operação (apaga a transferência junto)' })
    @ApiConflictResponse({ description: 'Sem esta compra, uma venda ficaria maior que a quantidade' })
    removeOperation(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('operationId', ParseUUIDPipe) operationId: string,
    ) {
        return this.investments.removeOperation(userId, id, operationId);
    }

    @Post(':id/incomes')
    @ApiOperation({ summary: 'Registrar dividendo, JCP ou rendimento (entra como receita)' })
    addIncome(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: CreateIncomeDto,
    ) {
        return this.portfolio.addIncome(userId, id, dto);
    }

    @Delete(':id/incomes/:incomeId')
    @ApiOperation({ summary: 'Desfazer provento (apaga a receita junto)' })
    removeIncome(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('incomeId', ParseUUIDPipe) incomeId: string,
    ) {
        return this.portfolio.removeIncome(userId, id, incomeId);
    }
}
