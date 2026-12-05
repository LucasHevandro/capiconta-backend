import { Prisma } from '../generated/prisma/client';

/** Violação de unique (P2002), ex.: categoria com nome repetido. */
export function isUniqueViolation(error: unknown): boolean {
    return (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
    );
}