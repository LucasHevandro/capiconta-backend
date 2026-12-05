import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { GoalStatus } from '../../generated/prisma/client';
import { CreateGoalDto } from './create-goal.dto';

export class UpdateGoalDto extends PartialType(CreateGoalDto) {
    @ApiPropertyOptional({ enum: GoalStatus, description: 'COMPLETED conclui, ARCHIVED arquiva, ACTIVE reabre' })
    @IsOptional()
    @IsEnum(GoalStatus)
    status?: GoalStatus;
}