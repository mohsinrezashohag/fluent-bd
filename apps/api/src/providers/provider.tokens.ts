/**
 * DI tokens for the vendor-agnostic provider interfaces (TD §1.4). Domain code injects these
 * tokens — never a concrete vendor SDK (CLAUDE.md §7.4).
 */
export const SMS_PROVIDER = Symbol('SmsProvider');
export const PAYMENT_PROVIDER = Symbol('PaymentProvider');
export const DISBURSEMENT_PROVIDER = Symbol('DisbursementProvider');
export const MEDIA_PROVIDER = Symbol('MediaProvider');
export const STORAGE_PROVIDER = Symbol('StorageProvider');
