import * as Sentry from '@sentry/nestjs';
import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import { mapPrismaError } from './prisma-error-map';

type RequestWithUser = Request & { user?: { id?: string } };

/**
 * Erros do Prisma que chegam até o controller.
 * Sem este filtro, todos viram 500 genérico e não deixam rastro útil no log.
 */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientValidationError)
export class PrismaExceptionFilter implements ExceptionFilter {
    private readonly logger = new Logger('Prisma');

    catch(
        exception: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientValidationError,
        host: ArgumentsHost,
    ) {
        const http = host.switchToHttp();
        const request = http.getRequest<RequestWithUser>();
        const response = http.getResponse<Response>();
        const where = `${request.method} ${request.url} (usuário ${request.user?.id ?? 'anônimo'})`;

        // Dado que passou pelos DTOs mas o Prisma recusou (ex.: null em campo obrigatório)
        if (exception instanceof Prisma.PrismaClientValidationError) {
            this.logger.warn(`Dados recusados pelo Prisma em ${where}: ${exception.message}`);
            return this.reply(response, HttpStatus.BAD_REQUEST, 'Dados inválidos.');
        }

        const mapped = mapPrismaError(exception.code);
        if (mapped) {
            this.logger.warn(`${exception.code} em ${where}: ${exception.message}`);
            return this.reply(response, mapped.status, mapped.message);
        }

        this.logger.error(`${exception.code} em ${where}`, exception.stack);
        // Este filtro responde o erro, então o Sentry não o veria: o código inesperado vai para lá
        Sentry.captureException(exception);
        return this.reply(response, HttpStatus.INTERNAL_SERVER_ERROR, 'Erro interno no servidor.');
    }

    /** Mesmo formato das respostas de erro do Nest ({ statusCode, message, error }). */
    private reply(response: Response, status: HttpStatus, message: string) {
        response.status(status).json({
            statusCode: status,
            message,
            error: HttpStatus[status]
                .toLowerCase()
                .split('_')
                .map((w) => w[0].toUpperCase() + w.slice(1))
                .join(' '),
        });
    }
}