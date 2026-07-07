import { Logger } from '@nestjs/common';
import { ConsoleSmsProvider } from './console-sms.provider';

describe('ConsoleSmsProvider', () => {
  it('logs the OTP code and returns sent', async () => {
    const spy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const result = await new ConsoleSmsProvider().sendOtp({
      to: '+8801700000000',
      code: '123456',
      ttlSeconds: 120,
    });
    expect(result.status).toBe('sent');
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('123456'));
    spy.mockRestore();
  });
});
