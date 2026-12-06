import { HttpStatus } from '@nestjs/common';
import { mapPrismaError } from './prisma-error-map';

describe('mapPrismaError', () => {
    it('unique vira 409', () => {
        expect(mapPrismaError('P2002')?.status).toBe(HttpStatus.CONFLICT);
    });

    it('chave estrangeira vira 409', () => {
        expect(mapPrismaError('P2003')?.status).toBe(HttpStatus.CONFLICT);
    });

    it('registro inexistente vira 404', () => {
        expect(mapPrismaError('P2025')?.status).toBe(HttpStatus.NOT_FOUND);
    });

    it('valor longo demais vira 400', () => {
        expect(mapPrismaError('P2000')?.status).toBe(HttpStatus.BAD_REQUEST);
    });

    it('código desconhecido não é mapeado (vira 500 no filtro)', () => {
        expect(mapPrismaError('P1001')).toBeNull();
    });
});