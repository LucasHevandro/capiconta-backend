import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { MonthsQueryDto, YearQueryDto } from './dto/reports-query.dto';
import { ReportsService } from './reports.service';

@ApiTags('Relatórios')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('reports')
export class ReportsController {
    constructor(private reports: ReportsService) { }

    @Get('monthly')
    @ApiOperation({ summary: 'Entradas, saídas e gasto por categoria, mês a mês' })
    monthly(@CurrentUser('id') userId: string, @Query() query: MonthsQueryDto) {
        return this.reports.monthly(userId, query.months);
    }

    @Get('net-worth')
    @ApiOperation({ summary: 'Patrimônio no fim de cada mês: contas, cartões e investimentos' })
    netWorth(@CurrentUser('id') userId: string, @Query() query: MonthsQueryDto) {
        return this.reports.netWorth(userId, query.months);
    }

    @Get('year')
    @ApiOperation({ summary: 'Resumo do ano: categorias, holerites (INSS e IRRF) e proventos' })
    year(@CurrentUser('id') userId: string, @Query() query: YearQueryDto) {
        return this.reports.year(userId, query.year);
    }
}