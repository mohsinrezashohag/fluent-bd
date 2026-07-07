import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * OpenAPI schema classes for the standard response/error envelope (CLAUDE.md §9; TD §3.1). These mirror
 * the structural helpers in `@fluentbd/shared` and exist so the envelope, pagination, and error shapes
 * land in `components.schemas` of the generated spec — referenced by the `ApiEnvelope` decorator.
 */
export class PaginationMetaDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Opaque cursor for the next page; null on the last page.',
  })
  next_cursor!: string | null;

  @ApiProperty({ type: Number, description: 'Page size applied to this result.' })
  limit!: number;
}

export class ResponseMetaDto {
  @ApiPropertyOptional({ type: () => PaginationMetaDto })
  pagination?: PaginationMetaDto;
}

export class ApiErrorDto {
  @ApiProperty({ description: 'Machine-readable error code, e.g. `wallet_insufficient_funds`.' })
  code!: string;

  @ApiProperty({ description: 'Human-readable error message.' })
  message!: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  details?: Record<string, unknown>;
}

/** The standard error body returned on failure: `{ error: { code, message, details? } }`. */
export class ApiErrorEnvelopeDto {
  @ApiProperty({ type: () => ApiErrorDto })
  error!: ApiErrorDto;
}
