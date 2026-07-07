/**
 * OpenAPI response DTO for the owner-facing KYC status (CLAUDE.md §9). The document pointer is never
 * exposed here (staff-only). `GET /me/kyc` returns this or null when the user has no KYC record.
 */
export class OwnKycViewDto {
  id!: string;
  /** nid | passport | driving_license. */
  docType!: string;
  /** pending | approved | rejected. */
  status!: string;
  submittedAt!: string;
}
