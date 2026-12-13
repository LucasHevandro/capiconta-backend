import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    MinLength,
    ValidateIf,
} from 'class-validator';

export class UpdateProfileDto {
    @ApiPropertyOptional({ example: 'Lucas Hevandro' })
    @IsOptional()
    @IsString()
    @MinLength(2)
    @MaxLength(100)
    name?: string;

    @ApiPropertyOptional({ example: 5, nullable: true, description: 'Dia em que recebe o salário (1–28); null apaga' })
    @ValidateIf((_, value) => value !== null)
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(28)
    salaryDay?: number | null;

    @ApiPropertyOptional({ description: 'Receber o resumo do mês por e-mail e notificação' })
    @IsOptional()
    @IsBoolean()
    monthlySummary?: boolean;
}

export class ChangePasswordDto {
    @ApiPropertyOptional({ description: 'Senha atual. Conta só do Google, ainda sem senha, não precisa' })
    @IsOptional()
    @IsString()
    @MaxLength(64)
    currentPassword?: string;

    @ApiProperty({ example: 'NovaSenh@123', minLength: 8 })
    @IsString()
    @MinLength(8)
    @MaxLength(64)
    newPassword: string;
}

/** Confirmação de operação sensível: a senha atual, ou o e-mail digitado em conta só do Google */
export class ConfirmIdentityDto {
    @ApiPropertyOptional()
    @IsOptional()
    @IsString()
    @MaxLength(64)
    password?: string;

    @ApiPropertyOptional({ description: 'Conta só do Google: o e-mail atual, digitado' })
    @IsOptional()
    @IsString()
    @MaxLength(254)
    confirmEmail?: string;
}

export class ChangeEmailDto extends ConfirmIdentityDto {
    @ApiProperty({ example: 'novo@email.com' })
    @IsEmail()
    @MaxLength(254)
    newEmail: string;
}

export class ConfirmEmailDto {
    @ApiProperty({ description: 'Token recebido no link do e-mail' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    token: string;
}

export class RevokeOtherSessionsDto {
    @ApiProperty({ description: 'O refresh token deste aparelho: a sessão dele continua' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(2000)
    refreshToken: string;
}