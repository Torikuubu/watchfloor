/* In-process event bus for live updates (ADR-0003). One API instance only: running
   several needs PostgreSQL LISTEN/NOTIFY or similar (phase 6). Events carry IDs and
   versions, never incident content. */
import type {ChangeEvent} from './commands.ts';

export interface EventBus {
  publish(e: ChangeEvent): void;
  subscribe(fn: (e: ChangeEvent) => void): () => void;
  size(): number;
}

export function eventBus(): EventBus {
  const subs = new Set<(e: ChangeEvent) => void>();
  return {
    publish(e) { subs.forEach(fn => { try { fn(e); } catch { /* one broken stream must not stop the others */ } }); },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
    size: () => subs.size,
  };
}
