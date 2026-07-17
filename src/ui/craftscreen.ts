/**
 * Crafting / inventory screen (TAB). Lists resources, recipes, craft buttons.
 */
import { RECIPES, type Inventory, type Recipe } from '../gameplay/inventory';

const ITEM_LABELS: Record<string, string> = {
  herb_green: 'Green Herb',
  syringe: 'Syringe',
  boar_hide: 'Boar Hide',
  deer_hide: 'Deer Hide',
  meat: 'Raw Meat',
  palm_fiber: 'Palm Fiber',
  scrap: 'Scrap',
};

export class CraftScreen {
  private root: HTMLDivElement;
  isOpen = false;
  onCraft: ((r: Recipe) => void) | null = null;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'craft-screen';
    this.root.innerHTML = `
      <style>
        #craft-screen { position: fixed; inset: 0; background: rgba(4, 14, 18, 0.92);
          z-index: 60; display: none; color: #d8ecd8;
          font-family: 'Segoe UI', system-ui, sans-serif; }
        #craft-screen.open { display: flex; }
        #craft-screen .panel { margin: auto; width: 620px; max-height: 76vh; overflow: auto;
          background: #0d2230; border: 1px solid #2a4a55; border-radius: 8px; padding: 24px; }
        #craft-screen h2 { margin: 0 0 4px; letter-spacing: 0.3em; font-size: 20px; }
        #craft-screen .sub { opacity: 0.6; font-size: 12px; margin-bottom: 16px; }
        #craft-screen .inv { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; }
        #craft-screen .inv span { background: #123243; padding: 5px 10px; border-radius: 4px; font-size: 13px; }
        #craft-screen .recipe { display: flex; justify-content: space-between; align-items: center;
          padding: 10px 12px; margin: 6px 0; background: #123243; border-radius: 5px; }
        #craft-screen .recipe.owned { opacity: 0.45; }
        #craft-screen .recipe .info small { display: block; opacity: 0.65; margin-top: 2px; }
        #craft-screen .recipe .cost { font-size: 11px; color: #9fc8b0; margin-top: 3px; }
        #craft-screen button { background: #2a6e3f; color: #fff; border: 0; padding: 7px 16px;
          border-radius: 4px; cursor: pointer; font-weight: 600; }
        #craft-screen button:disabled { background: #334; cursor: default; }
      </style>
      <div class="panel">
        <h2>FIELD CRAFTING</h2>
        <div class="sub">TAB — close</div>
        <div class="inv"></div>
        <div class="recipes"></div>
      </div>`;
    document.body.appendChild(this.root);
  }

  toggle(inv: Inventory): void {
    this.isOpen = !this.isOpen;
    this.root.classList.toggle('open', this.isOpen);
    if (this.isOpen) this.render(inv);
  }

  close(): void {
    this.isOpen = false;
    this.root.classList.remove('open');
  }

  render(inv: Inventory): void {
    const invEl = this.root.querySelector('.inv')!;
    invEl.innerHTML =
      `<span>SLOTS ${inv.used}/${inv.cap}</span>` +
      Object.entries(inv.items)
        .map(([k, v]) => `<span>${ITEM_LABELS[k] ?? k} ×${v}</span>`)
        .join('');
    const listEl = this.root.querySelector('.recipes')!;
    listEl.innerHTML = '';
    for (const r of RECIPES) {
      const owned = r.kind === 'upgrade' && inv.upgrades.has(r.id);
      const row = document.createElement('div');
      row.className = 'recipe' + (owned ? ' owned' : '');
      const cost = Object.entries(r.cost)
        .map(([k, v]) => `${ITEM_LABELS[k] ?? k} ×${v}`)
        .join(' + ');
      row.innerHTML = `<div class="info"><b>${r.name}</b><small>${r.desc}</small><div class="cost">${cost}</div></div>`;
      const btn = document.createElement('button');
      btn.textContent = owned ? 'OWNED' : 'CRAFT';
      btn.disabled = owned || !inv.canCraft(r);
      btn.onclick = () => {
        if (inv.craft(r)) {
          if (this.onCraft) this.onCraft(r);
          this.render(inv);
        }
      };
      row.appendChild(btn);
      listEl.appendChild(row);
    }
  }
}
