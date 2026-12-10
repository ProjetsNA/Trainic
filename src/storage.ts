// Finished rides, kept in this browser (IndexedDB) so they can be downloaded
// again or uploaded to Nolio later.

export interface SavedRide {
  id: string; // start time, ISO
  name: string;
  fit: Uint8Array;
  seconds: number;
  avgPower: number | null;
  uploaded: boolean;
}

const DB = 'trainic';
const STORE = 'rides';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRide(ride: SavedRide): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(ride);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function downloadFit(ride: Pick<SavedRide, 'name' | 'fit'>): void {
  const blob = new Blob([ride.fit as BlobPart], { type: 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${ride.name}.fit`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
