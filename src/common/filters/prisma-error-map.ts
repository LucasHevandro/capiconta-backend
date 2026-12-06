import { HttpStatus } from '@nestjs/common';

export interface MappedPrismaError {
    status: HttpStatus;
    message: string;
}

/**
 * Resposta HTTP para cada código de erro conhecido do Prisma.
 * Códigos fora da lista viram 500 (erro nosso, não do usuário).
 * https://www.prisma.io/docs/orm/reference/error-reference
 */
const KNOWN: Record<string, MappedPrismaError> = {
    // Valor maior que a coluna
    P2000: { status: HttpStatus.BAD_REQUEST, message: 'Um dos valores é longo demais.' },
    // Unique (ex.: cadastro com o mesmo e-mail enviado duas vezes ao mesmo tempo)
    P2002: { status: HttpStatus.CONFLICT, message: 'Já existe um registro com esses dados.' },
    // Chave estrangeira (ex.: excluir uma conta que ganhou um lançamento no meio do caminho)
    P2003: {
        status: HttpStatus.CONFLICT,
        message: 'Este registro está ligado a outros dados e não pode ser alterado ou excluído.',
    },
    // Registro sumiu entre a leitura e a escrita
    P2025: { status: HttpStatus.NOT_FOUND, message: 'Registro não encontrado.' },
};

export function mapPrismaError(code: string): MappedPrismaError | null {
    return KNOWN[code] ?? null;
}