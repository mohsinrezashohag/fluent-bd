import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CreateRoomInput,
  JoinToken,
  JoinTokenInput,
  MediaProvider,
  Room,
} from './media-provider.interface';

/** Dev media adapter: hands out fake room ids and opaque join tokens (no real SFU). */
@Injectable()
export class MockMediaProvider implements MediaProvider {
  readonly name = 'mock';
  private readonly logger = new Logger(MockMediaProvider.name);

  async createRoom(input: CreateRoomInput): Promise<Room> {
    const room: Room = { roomId: `mockroom_${randomUUID()}`, name: input.name };
    this.logger.log(`Created mock room ${room.roomId} (${room.name})`);
    return room;
  }

  async issueJoinToken(input: JoinTokenInput): Promise<JoinToken> {
    const claims = Buffer.from(`${input.roomId}:${input.identity}:${input.role}`).toString(
      'base64url',
    );
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    return { token: `mocktoken.${claims}`, url: `mock://media/${input.roomId}`, expiresAt };
  }
}
