import {
    Body,
    Controller,
    Get,
    HttpCode,
    HttpStatus,
    Post,
    UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
    ApiBadRequestResponse,
    ApiBearerAuth,
    ApiConflictResponse,
    ApiCreatedResponse,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
    ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { GoogleLoginDto } from './dto/google-login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { JwtRefreshGuard } from './guards/jwt-refresh.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
    constructor(private authService: AuthService) { }

    @Public()
    @Post('register')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @ApiOperation({ summary: 'Cadastrar novo usuário' })
    @ApiCreatedResponse({ description: 'Usuário criado com categorias padrão' })
    @ApiConflictResponse({ description: 'E-mail já cadastrado' })
    register(@Body() dto: RegisterDto) {
        return this.authService.register(dto);
    }

    @Public()
    @Post('login')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Login com e-mail e senha' })
    @ApiOkResponse({ description: 'Login realizado' })
    @ApiUnauthorizedResponse({ description: 'Credenciais inválidas' })
    login(@Body() dto: LoginDto) {
        return this.authService.login(dto);
    }

    @Public()
    @Post('google')
    @Throttle({ default: { limit: 10, ttl: 60_000 } })
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Login ou cadastro com conta Google' })
    @ApiOkResponse({ description: 'Autenticado com Google' })
    @ApiUnauthorizedResponse({ description: 'Token do Google inválido' })
    googleLogin(@Body() dto: GoogleLoginDto) {
        return this.authService.googleLogin(dto.credential);
    }

    // Público para o JwtGuard global (o access token já venceu); quem confere é o JwtRefreshGuard
    @Public()
    @Post('refresh')
    @HttpCode(HttpStatus.OK)
    @UseGuards(JwtRefreshGuard)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Renovar tokens (envie o refresh token no Bearer)' })
    refresh(@CurrentUser() user: { id: string; refreshToken: string }) {
        return this.authService.refresh(user.id, user.refreshToken);
    }

    @Post('logout')
    @HttpCode(HttpStatus.OK)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Encerrar todas as sessões do usuário' })
    logout(@CurrentUser('id') userId: string) {
        return this.authService.logout(userId);
    }

    @Get('me')
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Dados do usuário autenticado' })
    me(@CurrentUser('id') userId: string) {
        return this.authService.me(userId);
    }

    @Post('me/onboarding')
    @HttpCode(HttpStatus.OK)
    @ApiBearerAuth()
    @ApiOperation({ summary: 'Marca o onboarding como concluído (ou pulado); não volta a aparecer' })
    completeOnboarding(@CurrentUser('id') userId: string) {
        return this.authService.completeOnboarding(userId);
    }

    @Public()
    @Post('forgot-password')
    @Throttle({ default: { limit: 3, ttl: 60_000 } })
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Solicitar e-mail de redefinição de senha' })
    @ApiOkResponse({ description: 'Resposta genérica, exista ou não a conta' })
    forgotPassword(@Body() dto: ForgotPasswordDto) {
        return this.authService.forgotPassword(dto.email);
    }

    @Public()
    @Post('reset-password')
    @Throttle({ default: { limit: 5, ttl: 60_000 } })
    @HttpCode(HttpStatus.OK)
    @ApiOperation({ summary: 'Redefinir senha com o token do e-mail' })
    @ApiOkResponse({ description: 'Senha redefinida' })
    @ApiBadRequestResponse({ description: 'Link inválido, usado ou expirado' })
    resetPassword(@Body() dto: ResetPasswordDto) {
        return this.authService.resetPassword(dto.token, dto.password);
    }
}