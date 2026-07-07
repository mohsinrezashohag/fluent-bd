import { Injectable, Logger } from '@nestjs/common';
import type { OutboxHandler } from './outbox-handler';

/**
 * Registry of outbox handlers keyed by event type. Consuming contexts (engagement, …) register their
 * handlers here on module init, so the relay can dispatch without the platform context importing them
 * — keeping the dependency arrow consumer → platform (§7). Many handlers may share an event type.
 */
@Injectable()
export class OutboxHandlerRegistry {
  private readonly logger = new Logger(OutboxHandlerRegistry.name);
  private readonly handlers = new Map<string, OutboxHandler[]>();

  register(handler: OutboxHandler): void {
    const list = this.handlers.get(handler.eventType) ?? [];
    list.push(handler);
    this.handlers.set(handler.eventType, list);
    this.logger.log(`Registered handler for "${handler.eventType}"`);
  }

  handlersFor(eventType: string): OutboxHandler[] {
    return this.handlers.get(eventType) ?? [];
  }
}
