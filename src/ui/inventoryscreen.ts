/**
 * Inventory screen (I). Lists currently owned items, upgrades, and capacity.
 */
import { type Inventory } from '../gameplay/inventory';

const ITEM_LABELS: Record<string, string> = {
  herb_green: 'Green Herb',
  syringe: 'Syringe',
  boar_hide: 'Boar Hide',
  deer_hide: 'Deer Hide',
  meat: 'Raw Meat',
  palm_fiber: 'Palm Fiber',
  scrap: 'Scrap',
};

const UPGRADE_LABELS: Record<string, string> = {
  ammo_pouch_1: 'Ammo Pouch I',
  quiver_1: 'Quiver I',
  holster_1: 'Quick Holster',
  medbag_1: 'Medicine Bag I',
};

export class InventoryScreen {
  private root: HTMLDivElement;
  isOpen = false;

  constructor() {
    this.root = document.createElement('div');
    this.root.id = 'inventory-screen';
    this.root.innerHTML = `
      <style>
        #inventory-screen { position: fixed; inset: 0; background: rgba(4, 14, 18, 0.92);
          z-index: 60; display: none; color: #d8ecd8;
          font-family: 'Segoe UI', system-ui, sans-serif; }
        #inventory-screen.open { display: flex; }
        #inventory-screen .panel { margin: auto; width: 620px; max-height: 76vh; overflow: auto;
          background: #0d2230; border: 1px solid #2a4a55; border-radius: 8px; padding: 24px; }
        #inventory-screen h2 { margin: 0 0 4px; letter-spacing: 0.3em; font-size: 20px; }
        #inventory-screen .sub { opacity: 0.6; font-size: 12px; margin-bottom: 24px; }
        
        #inventory-screen .section-title { font-size: 14px; letter-spacing: 0.1em; color: #9fc8b0; border-bottom: 1px solid #2a4a55; padding-bottom: 4px; margin-bottom: 12px; margin-top: 16px; }
        
        #inventory-screen .inv-grid { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; }
        #inventory-screen .inv-item { background: #123243; padding: 8px 12px; border-radius: 4px; font-size: 14px; display: flex; flex-direction: column; min-width: 100px; text-align: center; }
        #inventory-screen .inv-item b { font-size: 16px; color: #fff; margin-top: 4px; }
        
        #inventory-screen .upgrades-list { display: flex; flex-direction: column; gap: 6px; }
        #inventory-screen .upgrade-item { background: #123243; padding: 8px 12px; border-radius: 4px; font-size: 14px; opacity: 0.8; }
      </style>
      <div class="panel">
        <h2>INVENTORY</h2>
        <div class="sub">I or ESC — close</div>
        
        <div class="section-title">BACKPACK (<span class="cap-label">0/0</span>)</div>
        <div class="inv-grid"></div>
        
        <div class="section-title">UPGRADES</div>
        <div class="upgrades-list"></div>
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
    this.root.querySelector('.cap-label')!.textContent = `${inv.used}/${inv.cap}`;
    
    const invGrid = this.root.querySelector('.inv-grid')!;
    invGrid.innerHTML = '';
    
    const items = Object.entries(inv.items);
    if (items.length === 0) {
      invGrid.innerHTML = '<span style="opacity:0.5; font-size:13px; font-style:italic;">Backpack is empty</span>';
    } else {
      for (const [k, v] of items) {
        if (v > 0) {
          invGrid.innerHTML += `<div class="inv-item"><span>${ITEM_LABELS[k] ?? k}</span><b>×${v}</b></div>`;
        }
      }
    }

    const upgList = this.root.querySelector('.upgrades-list')!;
    upgList.innerHTML = '';
    if (inv.upgrades.size === 0) {
      upgList.innerHTML = '<span style="opacity:0.5; font-size:13px; font-style:italic;">No upgrades crafted</span>';
    } else {
      for (const upg of inv.upgrades) {
        upgList.innerHTML += `<div class="upgrade-item">${UPGRADE_LABELS[upg] ?? upg}</div>`;
      }
    }
  }
}
