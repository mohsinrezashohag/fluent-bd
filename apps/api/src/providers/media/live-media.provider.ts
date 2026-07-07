import { Injectable, NotImplementedException } from '@nestjs/common';
import {
  CreateRoomInput,
  JoinToken,
  JoinTokenInput,
  MediaProvider,
  Room,
} from './media-provider.interface';

/** Live media provider (LiveKit managed to start, per CLAUDE.md §3). STUB. */
@Injectable()
export class LiveMediaProvider implements MediaProvider {
  readonly name = 'live-media';

  createRoom(_input: CreateRoomInput): Promise<Room> {
    throw new NotImplementedException('LiveMediaProvider.createRoom is not implemented yet.');
  }

  issueJoinToken(_input: JoinTokenInput): Promise<JoinToken> {
    throw new NotImplementedException('LiveMediaProvider.issueJoinToken is not implemented yet.');
  }
}
