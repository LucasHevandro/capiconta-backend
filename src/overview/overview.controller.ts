import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { OverviewService } from './overview.service';

@ApiTags('Visão geral')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('overview')
export class OverviewController {
    constructor(private overview: OverviewService) { }

    @Get()
    @ApiOperation({ summary: 'Próximas contas (15 dias + atrasadas) e gastos do mês por categoria' })
    get(@CurrentUser('id') userId: string) {
        return this.overview.overview(userId);
    }
}