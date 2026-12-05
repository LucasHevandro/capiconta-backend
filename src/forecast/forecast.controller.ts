import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ForecastService } from './forecast.service';
import { ForecastQueryDto } from './dto/forecast-query.dto';

@ApiTags('Previsão')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('forecast')
export class ForecastController {
    constructor(private forecast: ForecastService) { }

    @Get()
    @ApiOperation({ summary: 'Saldo previsto mês a mês: fixas, dívidas, dia a dia e previstos' })
    get(@CurrentUser('id') userId: string, @Query() query: ForecastQueryDto) {
        return this.forecast.forecast(userId, query);
    }
}