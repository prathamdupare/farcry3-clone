/**
 * Skill tree screen (K). Two branches, click to unlock.
 */
import { SKILLS, type SkillDef, type SkillSystem } from '../gameplay/skills';

export class SkillScreen {
  private root: HTMLDivElement;
  isOpen = false;
  onUnlock: ((s: SkillDef) => void) | null = null;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'skill-screen';
    this.root.innerHTML = `
      <style>
        #skill-screen { position: fixed; inset: 0; background: rgba(4, 14, 18, 0.92);
          z-index: 60; display: none; color: #d8ecd8;
          font-family: 'Segoe UI', system-ui, sans-serif; }
        #skill-screen.open { display: flex; }
        #skill-screen .panel { margin: auto; width: 680px; max-height: 78vh; overflow: auto;
          background: #0d2230; border: 1px solid #2a4a55; border-radius: 8px; padding: 24px; }
        #skill-screen h2 { margin: 0 0 4px; letter-spacing: 0.3em; font-size: 20px; }
        #skill-screen .xp { color: #ffd94a; font-weight: 700; margin-bottom: 16px; }
        #skill-screen .branches { display: flex; gap: 16px; }
        #skill-screen .branch { flex: 1; }
        #skill-screen .branch h3 { letter-spacing: 0.2em; font-size: 14px; opacity: 0.8;
          border-bottom: 1px solid #2a4a55; padding-bottom: 6px; }
        #skill-screen .skill { padding: 10px 12px; margin: 8px 0; background: #123243;
          border-radius: 5px; }
        #skill-screen .skill.owned { border-left: 3px solid #40ff80; opacity: 0.6; }
        #skill-screen .skill small { display: block; opacity: 0.65; margin: 2px 0 6px; }
        #skill-screen button { background: #2a6e3f; color: #fff; border: 0; padding: 6px 14px;
          border-radius: 4px; cursor: pointer; font-weight: 600; }
        #skill-screen button:disabled { background: #334; cursor: default; }
        #skill-screen .cost { color: #ffd94a; font-size: 12px; margin-left: 8px; }
      </style>
      <div class="panel">
        <h2>SKILLS</h2>
        <div class="sub" style="opacity:0.6;font-size:12px">K — close</div>
        <div class="xp"></div>
        <div class="branches"></div>
      </div>`;
    document.body.appendChild(this.root);
  }

  toggle(skills: SkillSystem): void {
    this.isOpen = !this.isOpen;
    this.root.classList.toggle('open', this.isOpen);
    if (this.isOpen) this.render(skills);
  }

  close(): void {
    this.isOpen = false;
    this.root.classList.remove('open');
  }

  render(skills: SkillSystem): void {
    (this.root.querySelector('.xp') as HTMLElement).textContent = `${skills.xp} XP`;
    const branches = this.root.querySelector('.branches')!;
    branches.innerHTML = '';
    for (const branch of ['survival', 'combat'] as const) {
      const col = document.createElement('div');
      col.className = 'branch';
      col.innerHTML = `<h3>${branch.toUpperCase()}</h3>`;
      for (const s of SKILLS.filter((x) => x.branch === branch)) {
        const owned = skills.owned.has(s.id);
        const row = document.createElement('div');
        row.className = 'skill' + (owned ? ' owned' : '');
        row.innerHTML = `<b>${s.name}</b><span class="cost">${s.cost} XP</span><small>${s.desc}</small>`;
        const btn = document.createElement('button');
        btn.textContent = owned ? 'OWNED' : 'UNLOCK';
        btn.disabled = !skills.canUnlock(s);
        btn.onclick = () => {
          if (skills.unlock(s)) {
            if (this.onUnlock) this.onUnlock(s);
            this.render(skills);
          }
        };
        row.appendChild(btn);
        col.appendChild(row);
      }
      branches.appendChild(col);
    }
  }
}
