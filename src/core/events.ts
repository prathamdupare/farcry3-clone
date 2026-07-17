/**
 * Global event bus for cross-system communication.
 * Systems publish/subscribe here instead of reaching into each other.
 */

export interface GameEvents {
  // Progression
  OutpostLiberated: { outpostId: string };
  TowerUnlocked: { towerId: string };
  SkillUnlocked: { skillId: string };
  XPGained: { amount: number; reason: string };
  // Combat / stealth
  PlayerSpotted: { byEntity: number };
  AlarmRaised: { outpostId: string };
  EntityKilled: { entity: number; byPlayer: boolean; silent: boolean };
  NoiseHeard: { x: number; z: number; radius: number; byPlayer: boolean };
  // World
  ChunkLoaded: { cx: number; cz: number };
  ChunkUnloaded: { cx: number; cz: number };
  // Player
  PlayerDied: { cause: string };
  PlayerRespawned: Record<string, never>;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<string, Set<Handler<unknown>>>();

  on<K extends keyof GameEvents>(event: K, handler: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as Handler<unknown>);
    return () => set!.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof GameEvents>(event: K, payload: GameEvents[K]): void {
    const set = this.handlers.get(event);
    if (!set) return;
    for (const h of set) (h as Handler<GameEvents[K]>)(payload);
  }

  clear(): void {
    this.handlers.clear();
  }
}

export const bus = new EventBus();
