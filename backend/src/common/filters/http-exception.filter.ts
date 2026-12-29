import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const name = (exception as { name?: string } | null)?.name;
    const isBadInput = name === 'CastError' || name === 'ValidationError';
    const status = exception instanceof HttpException ? exception.getStatus() : isBadInput ? HttpStatus.BAD_REQUEST : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionResponse = exception instanceof HttpException ? exception.getResponse() : undefined;
    const message = status === HttpStatus.TOO_MANY_REQUESTS ? 'Too many requests, please try again later' : typeof exceptionResponse === 'string' ? exceptionResponse : typeof exceptionResponse === 'object' && exceptionResponse !== null && 'message' in exceptionResponse ? exceptionResponse.message : isBadInput ? 'Invalid input' : 'Internal server error';
    // Unexpected failures: log only the error class, code and route. Never the message, body,
    // headers or query (driver errors can embed document values such as e-mail addresses).
    if (status >= 500) this.logger.error(`${request.method} ${request.path} -> ${status} (${name ?? 'Error'}${(exception as { code?: unknown } | null)?.code ? ` code=${String((exception as { code?: unknown }).code)}` : ''})`);
    response.status(status).json({ statusCode: status, message, path: request.url, timestamp: new Date().toISOString() });
  }
}