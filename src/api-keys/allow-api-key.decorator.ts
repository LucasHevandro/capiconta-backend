import { SetMetadata } from '@nestjs/common';

export const ALLOW_API_KEY = 'allowApiKey';

/**
 * Rotas que aceitam chave de API (além do login normal). Sem esta marca, a chave é recusada:
 * perfil, senha, exclusão de conta, exportação e as próprias chaves ficam só com o login.
 */
export const AllowApiKey = () => SetMetadata(ALLOW_API_KEY, true);