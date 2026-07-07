export interface CreateRoomInput {
  name: string;
  maxParticipants?: number;
}

export interface Room {
  roomId: string;
  name: string;
}

export interface JoinTokenInput {
  roomId: string;
  identity: string;
  role: 'host' | 'participant';
}

export interface JoinToken {
  token: string;
  url: string;
  /** ISO-8601 expiry of the join token. */
  expiresAt: string;
}

/** Vendor-agnostic realtime media (TD §1.4: MediaProvider — LiveKit/mediasoup/managed SFU). */
export interface MediaProvider {
  readonly name: string;
  createRoom(input: CreateRoomInput): Promise<Room>;
  issueJoinToken(input: JoinTokenInput): Promise<JoinToken>;
}
