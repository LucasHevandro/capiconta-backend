import { generateApiKey, hashApiKey, isApiKey, scopeFor } from './api-key';

describe('chave de API', () => {
    it('gera chaves diferentes, reconhecíveis, e o hash não contém a chave', () => {
        const a = generateApiKey();
        const b = generateApiKey();
        expect(a.key).not.toBe(b.key);
        expect(a.key).toMatch(/^cpk_[A-Za-z0-9_-]{43}$/);
        expect(isApiKey(a.key)).toBe(true);
        expect(a.prefix).toBe(a.key.slice(0, 12));
        expect(a.hash).toBe(hashApiKey(a.key));
        expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
        expect(a.hash).not.toContain(a.key.slice(4));
    });

    it('JWT e textos quaisquer não são chave', () => {
        expect(isApiKey('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc')).toBe(false);
        expect(isApiKey('cpk_curta')).toBe(false);
    });

    it('GET lê, o resto escreve', () => {
        expect(scopeFor('get')).toBe('read');
        expect(scopeFor('POST')).toBe('write');
        expect(scopeFor('PATCH')).toBe('write');
        expect(scopeFor('DELETE')).toBe('write');
    });
});