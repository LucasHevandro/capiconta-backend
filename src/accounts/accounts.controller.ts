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
} from '@nestjs/common';
import {
    ApiBearerAuth,
    ApiConflictResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { AllowApiKey } from '../api-keys/allow-api-key.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AccountsService } from './accounts.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { UpdateAccountDto } from './dto/update-account.dto';
import { ListAccountsQueryDto } from './dto/list-accounts-query.dto';

@ApiTags('Contas')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('accounts')
export class AccountsController {
    constructor(private accounts: AccountsService) { }

    @Get()
    @ApiOperation({ summary: 'Listar contas com saldo atual' })
    findAll(
        @CurrentUser('id') userId: string,
        @Query() query: ListAccountsQueryDto,
    ) {
        return this.accounts.findAll(userId, query.includeArchived);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Detalhar uma conta' })
    findOne(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.accounts.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Criar conta' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateAccountDto) {
        return this.accounts.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar, arquivar ou reativar conta' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateAccountDto,
    ) {
        return this.accounts.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir conta sem lançamentos' })
    @ApiConflictResponse({ description: 'Conta em uso: arquive em vez de excluir' })
    remove(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.accounts.remove(userId, id);
    }
}