/** Decoded access-token payload. `typ` distinguishes access tokens from any future token kinds. */
export interface AccessTokenPayload {
  sub: string; // user id
  roles: string[];
  typ: 'access';
  iat?: number;
  exp?: number;
}

/** What the guards attach to the request after verifying the access token. */
export interface RequestUser {
  id: string;
  roles: string[];
}

/** Outcome of an OTP verification attempt (the service maps non-`ok` values to HTTP errors). */
export type OtpVerifyResult = 'ok' | 'not_found' | 'expired' | 'invalid' | 'too_many_attempts';
