import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { ToBoolean } from '../../common/transformers/to-boolean';

export class ListAccountsQueryDto {
    @ApiPropertyOptional({ default: false })
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    includeArchived?: boolean;
}