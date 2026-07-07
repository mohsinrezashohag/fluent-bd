import { Injectable, NotImplementedException } from '@nestjs/common';
import {
  DisburseInput,
  DisbursementProvider,
  DisbursementResult,
  DisbursementStatus,
} from './disbursement-provider.interface';

/** Live payout rail (bKash Disbursement / Nagad payout / bank transfer). STUB (CLAUDE.md §6.4). */
@Injectable()
export class LiveDisbursementProvider implements DisbursementProvider {
  readonly name = 'live-disbursement';

  disburse(_input: DisburseInput): Promise<DisbursementResult> {
    throw new NotImplementedException('LiveDisbursementProvider.disburse is not implemented yet.');
  }

  getStatus(_providerRef: string): Promise<DisbursementStatus> {
    throw new NotImplementedException('LiveDisbursementProvider.getStatus is not implemented yet.');
  }
}
