import { type Type, applyDecorators } from '@nestjs/common';
import { ApiCreatedResponse, ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import { ResponseMetaDto } from './envelope.dto';

export interface ApiEnvelopeOptions {
  /** `data` is an array of `model`. */
  isArray?: boolean;
  /** Document the response with 201 Created instead of 200 OK. */
  created?: boolean;
  description?: string;
}

/**
 * Documents the standard success envelope `{ data, meta? }` (CLAUDE.md §9). Pass the payload DTO to type
 * `data` precisely; omit it for a permissive `data` (object) — used for endpoints whose response DTO has
 * not been modelled yet (Option B: route/inputs are exact, payload tightened per-endpoint later). `meta`
 * carries optional cursor pagination.
 */
export function ApiEnvelope(
  model?: Type<unknown>,
  opts: ApiEnvelopeOptions = {},
): MethodDecorator & ClassDecorator {
  const dataSchema = model
    ? opts.isArray
      ? { type: 'array' as const, items: { $ref: getSchemaPath(model) } }
      : { $ref: getSchemaPath(model) }
    : { type: 'object' as const, additionalProperties: true };

  const schema = {
    type: 'object' as const,
    required: ['data'],
    properties: {
      data: dataSchema,
      meta: { $ref: getSchemaPath(ResponseMetaDto) },
    },
  };

  const responseDecorator = opts.created ? ApiCreatedResponse : ApiOkResponse;
  return applyDecorators(
    ApiExtraModels(ResponseMetaDto, ...(model ? [model] : [])),
    responseDecorator({ description: opts.description, schema }),
  );
}
