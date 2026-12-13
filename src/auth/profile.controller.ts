import { Body, Controller, Delete, Get, Header, HttpCode, HttpStatus, Patch, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import {
    ChangeEmailDto,
    ChangePasswordDto,
    ConfirmEmailDto,
    ConfirmIdentityDto,
    RevokeOtherSessionsDto,
    UpdateProfileDto,
} from './dto/profile.dto';
import { ProfileService } from './profile.service';
import { exportFileName } from './data-export';

@ApiTags('Conta')
@Controller('auth')
export class ProfileController {
    constructor(private profile: ProfileService) { }

    @Patch('me')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Atualiza nome e dia do salário' })
    update(@CurrentUser('id') userId: string, @Body() dto: UpdateProfileDto) {
        return this.profile.update(userId, dto);
    }

    @Post('me/password')
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Troca (ou cria) a senha; encerra as outras sessões e devolve tokens novos' })
    changePassword(@CurrentUser('id') userId: string, @Body() dto: ChangePasswordDto) {
        return this.profile.changePassword(userId, dto);
    }

    @Post('me/email')
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { limit: 3, ttl: 60_000 } })
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Pede a troca de e-mail: manda um link de confirmação para o endereço novo' })
    requestEmailChange(@CurrentUser('id') userId: string, @Body() dto: ChangeEmailDto) {
        return this.profile.requestEmailChange(userId, dto);
    }

    @Public()
    @Post('confirm-email')
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @ApiOperation({ summary: 'Confirma a troca de e-mail com o token do link' })
    confirmEmail(@Body() dto: ConfirmEmailDto) {
        return this.profile.confirmEmailChange(dto.token);
    }

    @Post('me/sessions/revoke-others')
    @HttpCode(HttpStatus.OK)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Encerra as sessões dos outros aparelhos' })
    revokeOthers(@CurrentUser('id') userId: string, @Body() dto: RevokeOtherSessionsDto) {
        return this.profile.revokeOtherSessions(userId, dto.refreshToken);
    }

    @Get('me/export')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @Header('Cache-Control', 'no-store')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Baixa todos os dados da conta num arquivo JSON' })
    async exportData(@CurrentUser('id') userId: string, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Content-Disposition', `attachment; filename="${exportFileName(new Date())}"`);
        return this.profile.exportData(userId);
    }

    @Delete('me')
    @HttpCode(HttpStatus.NO_CONTENT)
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Exclui a conta e todos os dados' })
    deleteAccount(@CurrentUser('id') userId: string, @Body() dto: ConfirmIdentityDto) {
        return this.profile.deleteAccount(userId, dto);
    }
}