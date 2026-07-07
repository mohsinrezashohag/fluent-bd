import createClient, { type Client, type ClientOptions } from 'openapi-fetch';
import type { paths } from './generated/api';

export type { paths, components, operations } from './generated/api';

/** A fully-typed FluentBD API client (CLAUDE.md §9). Every path, method, param, request body and
 *  response is checked against the generated OpenAPI types — clients never hand-roll API types. */
export type FluentbdApiClient = Client<paths>;

/**
 * Create a typed FluentBD API client. Point `baseUrl` at the versioned API root, e.g.
 * `https://api.fluentbd.com/api/v1`. Pass `headers` (e.g. the bearer token) via the options or per-call.
 */
export function createApiClient(options: ClientOptions): FluentbdApiClient {
  return createClient<paths>(options);
}
