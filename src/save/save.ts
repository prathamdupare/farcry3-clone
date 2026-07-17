/**
 * Persistent save state (IndexedDB via idb). Autosave on major events +
 * interval; manual slots later. Session/transient state lives elsewhere.
 */
import { openDB, type IDBPDatabase } from 'idb';

export interface SaveData {
  version: 1;
  savedAt: number;
  player: {
    x: number;
    y: number;
    z: number;
    health: number;
    xp: number;
    skills: string[];
  };
  weapons: {
    mag: Record<string, number>;
    reserve: Record<string, number>;
  };
  liberatedOutposts: string[];
  unlockedTowers: string[];
  disabledAlarms: string[];
  inventory: Record<string, number>;
  craftedUpgrades: string[];
}

const DB_NAME = 'islandfall';
const STORE = 'saves';
const SLOT = 'autosave';

let db: IDBPDatabase | null = null;

async function getDB(): Promise<IDBPDatabase> {
  if (db) return db;
  db = await openDB(DB_NAME, 1, {
    upgrade(d) {
      d.createObjectStore(STORE);
    },
  });
  return db;
}

export async function writeSave(data: SaveData, slot = SLOT): Promise<void> {
  const d = await getDB();
  await d.put(STORE, data, slot);
}

export async function readSave(slot = SLOT): Promise<SaveData | null> {
  const d = await getDB();
  const data = await d.get(STORE, slot);
  return (data as SaveData) ?? null;
}

export async function deleteSave(slot = SLOT): Promise<void> {
  const d = await getDB();
  await d.delete(STORE, slot);
}
