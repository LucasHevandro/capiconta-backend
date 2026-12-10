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
import { ApiBearerAuth, ApiConflictResponse, ApiNotFoundResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ListAccountsQueryDto } from '../accounts/dto/list-accounts-query.dto';
import { InvestmentsService } from './investments.service';
import { CreateInvestmentDto } from './dto/create-investment.dto';
import { UpdateInvestmentDto } from './dto/update-investment.dto';
import { CreateOperationDto } from './dto/create-operation.dto';
import { LookupQueryDto } from './dto/lookup-query.dto';

@ApiTags('Investimentos')
@ApiBearerAuth()
@Controller('investments')
export class InvestmentsController {
    constructor(private investments: InvestmentsService) { }

    @Get()
    @ApiOperation({ summary: 'Listar investimentos com a posição de cada um' })
    findAll(@CurrentUser('id') userId: string, @Query() query: ListAccountsQueryDto) {
        return this.investments.findAll(userId, query.includeArchived);
    }

    // Antes de ':id'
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
}