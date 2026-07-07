import { beforeEach, describe, expect, it } from 'vitest';
import { clearAccessToken, getAccessToken, setAccessToken } from './access-token';

describe('access-token store (in-memory)', () => {
  beforeEach(() => clearAccessToken());

  it('is empty by default', () => {
    expect(getAccessToken()).toBeNull();
  });

  it('round-trips a token', () => {
    setAccessToken('access-123');
    expect(getAccessToken()).toBe('access-123');
  });

  it('clears back to null', () => {
    setAccessToken('access-123');
    clearAccessToken();
    expect(getAccessToken()).toBeNull();
  });
});
