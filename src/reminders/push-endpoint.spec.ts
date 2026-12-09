import { isAllowedPushEndpoint } from './push-endpoint';

describe('endereço de push', () => {
    it.each([
        'https://fcm.googleapis.com/fcm/send/abc123',
        'https://updates.push.services.mozilla.com/wpush/v2/abc',
        'https://web.push.apple.com/QGx',
        'https://wns2-by3p.notify.windows.com/w/?token=abc',
    ])('aceita %s', (endpoint) => {
        expect(isAllowedPushEndpoint(endpoint)).toBe(true);
    });

    it.each([
        'http://fcm.googleapis.com/fcm/send/abc',
        'https://fcm.googleapis.com:8443/fcm/send/abc',
        'https://fcm.googleapis.com.evil.com/x',
        'https://evilpush.apple.com.br/x',
        'https://localhost/x',
        'https://169.254.169.254/latest/meta-data',
        'não é url',
    ])('recusa %s', (endpoint) => {
        expect(isAllowedPushEndpoint(endpoint)).toBe(false);
    });
});