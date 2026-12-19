/**
 * Regras da chave de API, sem Nest nem Prisma: roda nos testes sem o client gerado.
 *
 * Formato: cpk_ + 43 caracteres aleatórios (32 bytes em base64url). Com essa entropia o
 * SHA-256 basta para guardar: não dá para adivinhar a chave a partir do hash, e a busca
 * é direta pelo hash, sem comparar senha por senha.
 */
import { createHash, randomBytes } from 'node:crypto';

export const API_KEY_PREFIX = 'cpk_';
export const API_KEY_SCOPES = ['read', 'write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
/** Chaves ativas por pessoa */
export const MAX_ACTIVE_KEYS = 10;

export function generateApiKey() {
    const key = API_KEY_PREFIX + randomBytes(32).toString('base64url');
    return { key, hash: hashApiKey(key), prefix: key.slice(0, API_KEY_PREFIX.length + 8) };
}

export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** Token do header parece chave de API (e não um JWT)? */
export const isApiKey = (token: string) => token.startsWith(API_KEY_PREFIX) && token.length === API_KEY_PREFIX.length + 43;

/** GET e HEAD leem; o resto altera. */
export const scopeFor = (method: string): ApiKeyScope =>
    ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) ? 'read' : 'write';