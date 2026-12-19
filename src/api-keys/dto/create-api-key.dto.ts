import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, ArrayUnique, IsArray, IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { API_KEY_SCOPES, type ApiKeyScope } from '../api-key';

export class CreateApiKeyDto {
    @ApiProperty({ example: 'Muse', description: 'Para reconhecer a chave na lista' })
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @IsString()
    @MinLength(1)
    @MaxLength(50)
    name: string;

    @ApiProperty({ enum: API_KEY_SCOPES, isArray: true, example: ['read', 'write'] })
    @IsArray()
    @ArrayMinSize(1)
    @ArrayUnique()
    @IsIn(API_KEY_SCOPES, { each: true })
    scopes: ApiKeyScope[];
}