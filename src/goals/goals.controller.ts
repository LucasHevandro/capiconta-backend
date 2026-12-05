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
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiConflictResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ListAccountsQueryDto } from '../accounts/dto/list-accounts-query.dto';
import { GoalsService } from './goals.service';
import { CreateGoalDto } from './dto/create-goal.dto';
import { UpdateGoalDto } from './dto/update-goal.dto';
import { ContributeDto } from './dto/contribute.dto';

@ApiTags('Metas')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('goals')
export class GoalsController {
    constructor(private goals: GoalsService) { }

    @Get()
    @ApiOperation({ summary: 'Listar metas com progresso, ritmo e previsão' })
    findAll(@CurrentUser('id') userId: string, @Query() query: ListAccountsQueryDto) {
        return this.goals.findAll(userId, query.includeArchived);
    }

    // Antes de ':id'
    @Get('suggestions/emergency')
    @ApiOperation({ summary: 'Sugestão de reserva de emergência: 6 meses de gastos médios' })
    emergency(@CurrentUser('id') userId: string) {
        return this.goals.emergencySuggestion(userId);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Meta com histórico de aportes' })
    findOne(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.goals.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Criar meta' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateGoalDto) {
        return this.goals.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar, concluir, arquivar ou reabrir meta' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateGoalDto,
    ) {
        return this.goals.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir meta' })
    @ApiConflictResponse({ description: 'Tem aportes com transferência: arquive ou desfaça antes' })
    remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.goals.remove(userId, id);
    }

    @Post(':id/contributions')
    @ApiOperation({ summary: 'Guardar ou retirar dinheiro da meta' })
    contribute(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: ContributeDto,
    ) {
        return this.goals.contribute(userId, id, dto);
    }

    @Delete(':id/contributions/:contributionId')
    @ApiOperation({ summary: 'Desfazer aporte ou retirada (apaga a transferência junto)' })
    removeContribution(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('contributionId', ParseUUIDPipe) contributionId: string,
    ) {
        return this.goals.removeContribution(userId, id, contributionId);
    }
}