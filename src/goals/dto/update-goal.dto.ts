import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { GoalStatus } from '../../generated/prisma/client';
import { CreateGoalDto } from './create-goal.dto';
import { IsOptionalNotNull } from '../../common/validators/is-optional-not-null';

export class UpdateGoalDto extends PartialType(CreateGoalDto, { skipNullProperties: false }) {
    @ApiPropertyOptional({ enum: GoalStatus, description: 'COMPLETED conclui, ARCHIVED arquiva, ACTIVE reabre' })
    @IsOptionalNotNull()
    @IsEnum(GoalStatus)
    status?: GoalStatus;
}