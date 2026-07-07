import type { components } from '@fluentbd/shared/client';

/**
 * View-model aliases derived from the generated OpenAPI client (CLAUDE.md §9 — the web app does NOT
 * hand-roll API types). Each is the response payload schema the API documents via `@ApiEnvelope(Dto)`.
 */
export type AuthUser = components['schemas']['AuthUserDto'];
export type AuthSession = components['schemas']['AuthSessionDto'];

// Discovery / matching
export type TutorCardView = components['schemas']['TutorCardViewDto'];
export type BookingView = components['schemas']['BookingViewDto'];

// Sessions
export type SessionView = components['schemas']['SessionViewDto'];
export type StartedSession = components['schemas']['StartedSessionDto'];
export type JoinTokenView = components['schemas']['JoinTokenViewDto'];
export type EndResult = components['schemas']['EndResultDto'];
export type ReviewView = components['schemas']['ReviewViewDto'];

// Wallet / payments
export type WalletBalances = components['schemas']['WalletBalancesDto'];
export type LedgerEntry = components['schemas']['LedgerEntryDto'];
export type PaymentInitiation = components['schemas']['PaymentInitiationDto'];
export type Entitlement = components['schemas']['EntitlementDto'];
export type Receipt = components['schemas']['ReceiptDto'];
export type ReceiptDetail = components['schemas']['ReceiptDetailDto'];

// Tutor (supply side)
export type TutorProfile = components['schemas']['TutorProfileViewDto'];
export type TutorVerification = components['schemas']['TutorVerificationViewDto'];
export type OwnKyc = components['schemas']['OwnKycViewDto'];
export type Availability = components['schemas']['AvailabilityViewDto'];
export type AvailabilitySlot = components['schemas']['AvailabilitySlotViewDto'];
export type Presence = components['schemas']['PresenceViewDto'];
export type Earning = components['schemas']['EarningViewDto'];
export type EarningsSummary = components['schemas']['EarningsSummaryDto'];
export type TutorPayout = components['schemas']['TutorPayoutViewDto'];

// Catalogue
export type Track = components['schemas']['TrackDto'];
export type Accent = components['schemas']['AccentDto'];
export type Product = components['schemas']['ProductDto'];

// Engagement
export type ProgressView = components['schemas']['ProgressViewDto'];
export type NotificationView = components['schemas']['NotificationViewDto'];
