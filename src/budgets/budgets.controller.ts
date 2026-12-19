import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    ParseUUIDPipe,
    Put,
    Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { MonthQueryDto } from '../transactions/dto/list-transactions-query.dto';
import { BudgetsService } from './budgets.service';
import { SetBudgetDto } from './dto/set-budget.dto';

@ApiTags('Orçamento')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('budgets')
export class BudgetsController {
    constructor(private budgets: BudgetsService) { }

    @Get()
    @ApiOperation({ summary: 'Orçamento do mês: limite, gasto e comprometido por categoria' })
    summary(@CurrentUser('id') userId: string, @Query() query: MonthQueryDto) {
        return this.budgets.summary(userId, query.month);
    }

    // Antes de ':categoryId' para não ser lido como id
    @Get('suggestions')
    @ApiOperation({ summary: 'Média dos últimos 3 meses por categoria (sugestão de limite)' })
    suggestions(@CurrentUser('id') userId: string, @Query() query: MonthQueryDto) {
        return this.budgets.suggestions(userId, query.month);
    }

    @Put(':categoryId')
    @ApiOperation({ summary: 'Definir limite: padrão (deste mês em diante) ou só do mês' })
    set(
        @CurrentUser('id') userId: string,
        @Param('categoryId', ParseUUIDPipe) categoryId: string,
        @Body() dto: SetBudgetDto,
    ) {
        return this.budgets.set(userId, categoryId, dto);
    }

    @Delete(':categoryId/months/:month')
    @ApiOperation({ summary: 'Remover o ajuste do mês (volta a valer o padrão)' })
    @ApiParam({ name: 'month', example: '2026-12' })
    removeOverride(
        @CurrentUser('id') userId: string,
        @Param('categoryId', ParseUUIDPipe) categoryId: string,
        @Param('month') month: string,
    ) {
        return this.budgets.removeOverride(userId, categoryId, month);
    }
}