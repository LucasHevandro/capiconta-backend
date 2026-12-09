import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Rota que não exige login. Todas as outras exigem: o JwtGuard é global (APP_GUARD),
 * então um controller novo já nasce protegido, sem precisar lembrar do @UseGuards.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);