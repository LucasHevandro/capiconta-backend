import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsNumber,
    IsOptional,
    IsString,
    MaxLength,
    MinLength,
    Validate,
    ValidateNested,
    ValidatorConstraint,
    type ValidatorConstraintInterface,
} from 'class-validator';
import { isAllowedPushEndpoint } from '../push-endpoint';

@ValidatorConstraint({ name: 'pushEndpoint' })
class PushEndpointConstraint implements ValidatorConstraintInterface {
    validate(value: unknown) {
        return typeof value === 'string' && isAllowedPushEndpoint(value);
    }
    defaultMessage() {
        return 'endpoint precisa ser de um serviço de push de navegador';
    }
}

export class PushKeysDto {
    @ApiProperty()
    @IsString()
    @MinLength(10)
    @MaxLength(200)
    p256dh: string;

    @ApiProperty()
    @IsString()
    @MinLength(10)
    @MaxLength(100)
    auth: string;
}

/** O que o navegador devolve em PushSubscription.toJSON() */
export class PushSubscriptionDto {
    @ApiProperty({ example: 'https://fcm.googleapis.com/fcm/send/…' })
    @IsString()
    @MaxLength(1000)
    @Validate(PushEndpointConstraint)
    endpoint: string;

    @ApiProperty({ type: PushKeysDto })
    @ValidateNested()
    @Type(() => PushKeysDto)
    keys: PushKeysDto;

    /** Vem no toJSON() do navegador (quase sempre null); não é usado */
    @IsOptional()
    @IsNumber()
    expirationTime?: number | null;
}

export class PushEndpointDto {
    @ApiProperty()
    @IsString()
    @MaxLength(1000)
    endpoint: string;
}