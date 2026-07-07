import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

/**
 * Renders every error in the standard envelope `{ error: { code, message, details } }` (CLAUDE.md
 * §9). A thrown HttpException may carry its own `code` (e.g. `new UnauthorizedException({ code:
 * 'otp_invalid', message })`); otherwise the code is derived from the HTTP status. Unknown errors
 * become a 500 with no internal detail leaked, and are logged.
 */
const STATUS_CODES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'bad_request',
  [HttpStatus.UNAUTHORIZED]: 'unauthorized',
  [HttpStatus.FORBIDDEN]: 'forbidden',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.CONFLICT]: 'conflict',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'unprocessable_entity',
  [HttpStatus.TOO_MANY_REQUESTS]: 'rate_limited',
};

interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      response.status(status).json({ error: this.toErrorBody(exception, status) });
      return;
    }

    this.logger.error(
      `Unhandled exception: ${exception instanceof Error ? exception.stack : String(exception)}`,
    );
    response
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: { code: 'internal_error', message: 'Internal server error' } });
  }

  private toErrorBody(exception: HttpException, status: number): ErrorBody {
    const fallbackCode = STATUS_CODES[status] ?? 'error';
    const payload = exception.getResponse();

    if (typeof payload === 'string') {
      return { code: fallbackCode, message: payload };
    }

    const obj = payload as Record<string, unknown>;
    const rawMessage = obj.message;

    // class-validator (ValidationPipe) returns `message: string[]`.
    if (Array.isArray(rawMessage)) {
      return {
        code: typeof obj.code === 'string' ? obj.code : 'validation_failed',
        message: 'Validation failed',
        details: { fields: rawMessage },
      };
    }

    return {
      code: typeof obj.code === 'string' ? obj.code : fallbackCode,
      message: typeof rawMessage === 'string' ? rawMessage : exception.message,
      ...(obj.details && typeof obj.details === 'object'
        ? { details: obj.details as Record<string, unknown> }
        : {}),
    };
  }
}
