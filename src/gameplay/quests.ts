/**
 * Lightweight quest system: ordered main-path objectives auto-advanced by
 * events, plus side activities surfaced on the HUD tracker.
 */
import { bus } from '../core/events';

export interface Quest {
  id: string;
  title: string;
  hint: string;
  done: boolean;
}

export class QuestSystem {
  quests: Quest[] = [
    { id: 'q_relay', title: 'Reactivate the South Shore Relay', hint: 'Climb the relay tower and activate the console', done: false },
    { id: 'q_outpost', title: 'Liberate Driftwood Camp', hint: 'Eliminate all guards — stealth or assault', done: false },
    { id: 'q_hunt', title: 'Hunt for supplies', hint: 'Kill a boar or deer and collect its hide', done: false },
    { id: 'q_craft', title: 'Field-craft an upgrade', hint: 'Use hides and fiber at the crafting menu (TAB)', done: false },
  ];
  onChange: (() => void) | null = null;

  constructor() {
    bus.on('TowerUnlocked', () => this.complete('q_relay'));
    bus.on('OutpostLiberated', () => this.complete('q_outpost'));
    bus.on('EntityKilled', ({ byPlayer }) => {
      // any player kill counts toward hunt quest if wildlife; simplified: any kill of wildlife handled by main
      void byPlayer;
    });
  }

  complete(id: string): void {
    const q = this.quests.find((x) => x.id === id);
    if (q && !q.done) {
      q.done = true;
      if (this.onChange) this.onChange();
    }
  }

  get active(): Quest | undefined {
    return this.quests.find((q) => !q.done);
  }
}
