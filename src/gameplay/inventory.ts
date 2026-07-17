/**
 * Inventory + crafting. Slot-based capacity (sum of item counts vs cap).
 * Recipes consume resources → upgrades (permanent perks) or consumables.
 * All shapes flow into SaveData.
 */

export interface Recipe {
  id: string;
  name: string;
  desc: string;
  cost: Record<string, number>;
  kind: 'upgrade' | 'consumable';
  gives?: { item: string; count: number };
}

export const RECIPES: Recipe[] = [
  {
    id: 'medkit', name: 'Field Syringe', kind: 'consumable',
    desc: '2 green herbs → 1 healing syringe',
    cost: { herb_green: 2 }, gives: { item: 'syringe', count: 1 },
  },
  {
    id: 'ammo_pouch', name: 'Ammo Pouch', kind: 'upgrade',
    desc: '+50% reserve ammo capacity',
    cost: { deer_hide: 2, scrap: 1 },
  },
  {
    id: 'holster_quick', name: 'Quick Holster', kind: 'upgrade',
    desc: '25% faster reloads',
    cost: { boar_hide: 2 },
  },
  {
    id: 'syringe_kit', name: 'Syringe Kit', kind: 'upgrade',
    desc: 'Carry up to 4 syringes (from 2)',
    cost: { palm_fiber: 2, scrap: 1 },
  },
  {
    id: 'hide_vest', name: 'Hide Vest', kind: 'upgrade',
    desc: '+25 max health',
    cost: { boar_hide: 3 },
  },
  {
    id: 'satchel', name: 'Forager Satchel', kind: 'upgrade',
    desc: 'Inventory capacity 12 → 20',
    cost: { deer_hide: 2, palm_fiber: 2 },
  },
];

export class Inventory {
  items: Record<string, number> = {};
  upgrades = new Set<string>();
  cap = 12;

  get used(): number {
    return Object.values(this.items).reduce((a, b) => a + b, 0);
  }

  count(item: string): number {
    return this.items[item] ?? 0;
  }

  syringeCap(): number {
    return this.upgrades.has('syringe_kit') ? 4 : 2;
  }

  add(item: string, n: number): boolean {
    // syringes respect their own cap
    if (item === 'syringe' && this.count('syringe') + n > this.syringeCap()) return false;
    if (this.used + n > this.cap) return false;
    this.items[item] = this.count(item) + n;
    return true;
  }

  remove(item: string, n: number): boolean {
    if (this.count(item) < n) return false;
    this.items[item] -= n;
    if (this.items[item] <= 0) delete this.items[item];
    return true;
  }

  canCraft(r: Recipe): boolean {
    if (r.kind === 'upgrade' && this.upgrades.has(r.id)) return false;
    if (r.gives && r.gives.item === 'syringe' && this.count('syringe') >= this.syringeCap()) return false;
    return Object.entries(r.cost).every(([item, n]) => this.count(item) >= n);
  }

  craft(r: Recipe): boolean {
    if (!this.canCraft(r)) return false;
    for (const [item, n] of Object.entries(r.cost)) this.remove(item, n);
    if (r.kind === 'upgrade') {
      this.upgrades.add(r.id);
      if (r.id === 'satchel') this.cap = 20;
    } else if (r.gives) {
      this.add(r.gives.item, r.gives.count);
    }
    return true;
  }

  serialize(): { items: Record<string, number>; upgrades: string[] } {
    return { items: { ...this.items }, upgrades: [...this.upgrades] };
  }

  load(items: Record<string, number>, upgrades: string[]): void {
    this.items = { ...items };
    this.upgrades = new Set(upgrades);
    if (this.upgrades.has('satchel')) this.cap = 20;
  }
}
