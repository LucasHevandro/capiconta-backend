import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ForecastService } from './forecast.service';
import { ForecastQueryDto } from './dto/forecast-query.dto';

@ApiTags('Previsão')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('forecast')
export class ForecastController {
    constructor(private forecast: ForecastService) { }

    @Get()
    @ApiOperation({ summary: 'Saldo previsto mês a mês: fixas, dívidas, dia a dia e previstos' })
    get(@CurrentUser('id') userId: string, @Query() query: ForecastQueryDto) {
        return this.forecast.forecast(userId, query);
    }
}