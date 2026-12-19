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
import { CategoriesService } from './categories.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { ListCategoriesQueryDto } from './dto/list-categories-query.dto';

@ApiTags('Categorias')
@ApiBearerAuth()
@AllowApiKey() // aceita chave de API (agentes), com escopos read/write
@Controller('categories')
export class CategoriesController {
    constructor(private categories: CategoriesService) { }

    @Get()
    @ApiOperation({ summary: 'Listar categorias (filtro opcional por tipo)' })
    findAll(
        @CurrentUser('id') userId: string,
        @Query() query: ListCategoriesQueryDto,
    ) {
        return this.categories.findAll(userId, query.kind, query.includeArchived);
    }

    @Get(':id')
    @ApiOperation({ summary: 'Detalhar uma categoria' })
    findOne(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.categories.findOne(userId, id);
    }

    @Post()
    @ApiOperation({ summary: 'Criar categoria' })
    @ApiConflictResponse({ description: 'Nome já usado nesse tipo' })
    create(@CurrentUser('id') userId: string, @Body() dto: CreateCategoryDto) {
        return this.categories.create(userId, dto);
    }

    @Patch(':id')
    @ApiOperation({ summary: 'Editar, arquivar ou reativar categoria' })
    update(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
        @Body() dto: UpdateCategoryDto,
    ) {
        return this.categories.update(userId, id, dto);
    }

    @Delete(':id')
    @HttpCode(HttpStatus.NO_CONTENT)
    @ApiOperation({ summary: 'Excluir categoria nunca usada' })
    @ApiConflictResponse({ description: 'Categoria em uso: arquive em vez de excluir' })
    remove(
        @CurrentUser('id') userId: string,
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.categories.remove(userId, id);
    }
}