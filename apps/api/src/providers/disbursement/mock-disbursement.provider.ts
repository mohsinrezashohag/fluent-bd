import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  DisburseInput,
  DisbursementProvider,
  DisbursementResult,
  DisbursementStatus,
} from './disbursement-provider.interface';

/** Dev payout adapter: pretends every disbursement succeeds, records it, and logs it. */
@Injectable()
export class MockDisbursementProvider implements DisbursementProvider {
  readonly name = 'mock';
  private readonly logger = new Logger(MockDisbursementProvider.name);
  private readonly sent = new Map<string, DisbursementStatus>();

  async disburse(input: DisburseInput): Promise<DisbursementResult> {
    const providerRef = `mockpayout_${randomUUID()}`;
    this.sent.set(providerRef, 'sent');
    this.logger.log(
      `Disbursed ref=${input.reference} amount=${input.amountMinor} ${input.currency} -> ${input.recipientRef}`,
    );
    return { providerRef, status: 'sent' };
  }

  async getStatus(providerRef: string): Promise<DisbursementStatus> {
    return this.sent.get(providerRef) ?? 'failed';
  }
}
