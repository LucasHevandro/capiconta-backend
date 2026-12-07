import { parseDuration } from './duration';

describe('parseDuration', () => {
    it.each([
        ['30s', 30_000],
        ['15m', 900_000],
        ['12h', 43_200_000],
        ['7d', 604_800_000],
    ])('%s', (value, ms) => {
        expect(parseDuration(value)).toBe(ms);
    });

    // A3 do code review: antes, qualquer formato desconhecido virava 7 dias em silêncio
    it.each(['15min', '1w', '7 d', '0m', '', 'abc'])('recusa "%s"', (value) => {
        expect(() => parseDuration(value)).toThrow('Duração inválida');
    });
});