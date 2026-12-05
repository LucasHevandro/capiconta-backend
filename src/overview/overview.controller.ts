import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { OverviewService } from './overview.service';

@ApiTags('Visão geral')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('overview')
export class OverviewController {
    constructor(private overview: OverviewService) { }

    @Get()
    @ApiOperation({ summary: 'Próximas contas (15 dias + atrasadas) e gastos do mês por categoria' })
    get(@CurrentUser('id') userId: string) {
        return this.overview.overview(userId);
    }
}