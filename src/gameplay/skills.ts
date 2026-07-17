/**
 * Skill tree + XP. Two branches (Survival / Combat), 9 skills.
 * Effects are read by systems via has() checks (wired in main).
 */
import { bus } from '../core/events';

export interface SkillDef {
  id: string;
  name: string;
  branch: 'survival' | 'combat';
  cost: number;
  desc: string;
}

export const SKILLS: SkillDef[] = [
  { id: 'scavenger', name: 'Scavenger', branch: 'survival', cost: 100, desc: '+1 hide from every animal kill' },
  { id: 'thick_skin', name: 'Thick Skin', branch: 'survival', cost: 150, desc: '+25 max health' },
  { id: 'field_medic', name: 'Field Medic', branch: 'survival', cost: 200, desc: 'Syringes heal 50% more' },
  { id: 'quiet_feet', name: 'Quiet Feet', branch: 'survival', cost: 250, desc: 'Footstep noise halved' },
  { id: 'steady_hands', name: 'Steady Hands', branch: 'combat', cost: 150, desc: '-30% weapon recoil' },
  { id: 'fast_hands', name: 'Fast Hands', branch: 'combat', cost: 150, desc: '20% faster reloads (stacks)' },
  { id: 'long_reach', name: 'Long Reach', branch: 'combat', cost: 200, desc: 'Takedown range +50%' },
  { id: 'ghost', name: 'Ghost', branch: 'combat', cost: 300, desc: 'Enemies spot you 30% slower' },
  { id: 'dead_eye', name: 'Dead Eye', branch: 'combat', cost: 350, desc: '-40% weapon spread' },
];

export const XP_VALUES = {
  guardKill: 50,
  silentTakedown: 75,
  animalKill: 25,
  outpostLiberated: 300,
  towerUnlocked: 150,
  craft: 10,
};

export class SkillSystem {
  xp = 0;
  owned = new Set<string>();

  has(id: string): boolean {
    return this.owned.has(id);
  }

  addXp(amount: number, reason: string): void {
    this.xp += amount;
    bus.emit('XPGained', { amount, reason });
  }

  canUnlock(def: SkillDef): boolean {
    return !this.owned.has(def.id) && this.xp >= def.cost;
  }

  unlock(def: SkillDef): boolean {
    if (!this.canUnlock(def)) return false;
    this.xp -= def.cost;
    this.owned.add(def.id);
    bus.emit('SkillUnlocked', { skillId: def.id });
    return true;
  }

  load(xp: number, skills: string[]): void {
    this.xp = xp;
    this.owned = new Set(skills);
  }
}
