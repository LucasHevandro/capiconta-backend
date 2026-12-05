import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    HttpStatus,
    Param,
    ParseUUIDPipe,
    Post,
    Query,
    UseGuards,
} from '@nestjs/common';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiConflictResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { JwtGuard } from '../auth/guards/jwt.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { DebtPaymentsService } from './debt-payments.service';
import { PayoffPlanService } from './payoff-plan.service';
import {
    CreateDebtPaymentDto,
    PaymentPreviewQueryDto,
    RenegotiateDebtDto,
} from './dto/debt-payment.dto';
import { PayoffPlanDto } from './dto/payoff-plan.dto';

@ApiTags('Dívidas')
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller('debts')
export class DebtPaymentsController {
    constructor(
        private payments: DebtPaymentsService,
        private payoff: PayoffPlanService,
    ) { }

    @Post('payoff-plan')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Simular plano de quitação (não grava nada)' })
    payoffPlan(@CurrentUser('id') userId: string, @Body() dto: PayoffPlanDto) {
        return this.payoff.plan(userId, dto);
    }

    @Get(':id/payments/preview')
    @ApiOperation({ summary: 'Prévia: juros, abatimento e saldo depois do pagamento' })
    preview(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Query() query: PaymentPreviewQueryDto,
    ) {
        return this.payments.preview(userId, id, query);
    }

    @Post(':id/payments')
    @ApiOperation({ summary: 'Registrar pagamento (cria o lançamento de saída)' })
    @ApiBadRequestResponse({ description: 'Valor maior que o saldo, dívida fechada, sem conta/categoria' })
    register(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: CreateDebtPaymentDto,
    ) {
        return this.payments.register(userId, id, dto);
    }

    @Delete(':id/payments/:paymentId')
    @ApiOperation({ summary: 'Estornar o pagamento mais recente' })
    @ApiConflictResponse({ description: 'Não é o mais recente, ou dívida renegociada' })
    reverse(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Param('paymentId', ParseUUIDPipe) paymentId: string,
    ) {
        return this.payments.reverse(userId, id, paymentId);
    }

    @Post(':id/renegotiate')
    @ApiOperation({ summary: 'Renegociar: fecha a dívida e cria o acordo (com entrada opcional)' })
    renegotiate(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: RenegotiateDebtDto,
    ) {
        return this.payments.renegotiate(userId, id, dto);
    }
}