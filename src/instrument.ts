import * as Sentry from '@sentry/nestjs';

/**
 * Monitoramento de erros. Importado antes de tudo no main.ts, como o Sentry pede.
 * Sem SENTRY_DSN (desenvolvimento, testes) não faz nada.
 *
 * Só erros, sem rastreamento de desempenho. E nada de dado pessoal ou financeiro: sem usuário
 * e IP, cookies, cabeçalhos (têm o token), corpos de requisição (valores, senhas), query string
 * (tokens dos links de e-mail), parâmetros das consultas ao banco e variáveis locais.
 */
const dsn = process.env.SENTRY_DSN;

if (dsn) {
    Sentry.init({
        dsn,
        environment: process.env.NODE_ENV ?? 'development',
        release: process.env.RAILWAY_GIT_COMMIT_SHA,
        tracesSampleRate: 0,
        dataCollection: {
            userInfo: false,
            cookies: false,
            httpHeaders: false,
            httpBodies: [],
            urlQueryParams: false,
            databaseQueryData: false,
            stackFrameVariables: false,
        },
    });
}