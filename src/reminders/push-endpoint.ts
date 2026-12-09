/**
 * A API faz um POST no endereço que o navegador informa ao ativar as notificações.
 * Para ninguém usar isso para fazer a API chamar um endereço qualquer, só valem os
 * serviços de push dos navegadores: Chrome/Edge/Android (Google), Firefox (Mozilla),
 * Safari/iPhone (Apple) e Edge no Windows (Microsoft).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^(.+\.)?push\.apple\.com$/, /^.+\.notify\.windows\.com$/];

export function isAllowedPushEndpoint(endpoint: string) {
    try {
        const url = new URL(endpoint);
        return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname));
    } catch {
        return false;
    }
}