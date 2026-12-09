import { Body, Controller, Delete, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PushEndpointDto, PushSubscriptionDto } from './dto/push-subscription.dto';
import { RemindersService } from './reminders.service';

@ApiTags('Lembretes')
@ApiBearerAuth()
@Controller('push')
export class RemindersController {
    constructor(private reminders: RemindersService) { }

    @Get('public-key')
    @ApiOperation({ summary: 'Chave pública VAPID (null quando as notificações estão desligadas)' })
    publicKey() {
        return this.reminders.getPublicKey();
    }

    @Post('subscriptions')
    @HttpCode(204)
    @ApiOperation({ summary: 'Ativa os lembretes neste aparelho (PushSubscription do navegador)' })
    subscribe(
        @CurrentUser('id') userId: string,
        @Body() dto: PushSubscriptionDto,
        @Headers('user-agent') userAgent?: string,
    ) {
        return this.reminders.subscribe(userId, dto, userAgent);
    }

    @Delete('subscriptions')
    @HttpCode(204)
    @ApiOperation({ summary: 'Desativa os lembretes neste aparelho' })
    unsubscribe(@CurrentUser('id') userId: string, @Body() dto: PushEndpointDto) {
        return this.reminders.unsubscribe(userId, dto.endpoint);
    }

    @Post('test')
    @Throttle({ default: { ttl: 60_000, limit: 5 } })
    @ApiOperation({ summary: 'Manda uma notificação de teste para os aparelhos da pessoa' })
    test(@CurrentUser('id') userId: string) {
        return this.reminders.sendTest(userId);
    }
}