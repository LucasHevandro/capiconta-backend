import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './dto/create-api-key.dto';

/** Só com o login normal: uma chave não cria nem revoga chaves (sem @AllowApiKey). */
@ApiTags('Chaves de API')
@ApiBearerAuth()
@Controller('api-keys')
export class ApiKeysController {
    constructor(private apiKeys: ApiKeysService) { }

    @Get()
    @ApiOperation({ summary: 'Listar as chaves (ativas e revogadas), sem a chave em si' })
    list(@CurrentUser('id') userId: string) {
        return this.apiKeys.list(userId);
    }

    @Post()
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @ApiOperation({ summary: 'Criar chave. A chave inteira volta só nesta resposta.' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateApiKeyDto) {
        return this.apiKeys.create(userId, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Revogar chave (para de funcionar na hora)' })
    revoke(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
        return this.apiKeys.revoke(userId, id);
    }
}