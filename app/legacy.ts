// Projects saved by the retired browser edition. They can only be downloaded.
import type { Photo, Project } from "./domain";
import { type Entry, zip } from "./zip";

type Stored = {
  projects: Project[];
  images: (Photo & { project: number; proposals?: unknown })[];
};
const database = (account: string) => `cota-v1-${account}`;

async function read<T>(account: string, key: string) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(database(account), 1);
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const entry = db.transaction("studio").objectStore("studio").get(key);
      entry.onsuccess = () => resolve(entry.result);
      entry.onerror = () => reject(entry.error);
    });
  } finally {
    db.close();
  }
}

export async function legacyProjects(account: string) {
  // Opening a missing database would create an empty one.
  if (!(await indexedDB.databases()).some((db) => db.name === database(account))) return [];
  return (await read<Stored>(account, "metadata"))?.projects ?? [];
}

export async function legacyBackup(account: string, id: number) {
  const data = await read<Stored>(account, "metadata");
  const project = data?.projects.find((p) => p.id === id);
  if (!data || !project) throw new Error("Project not found.");
  const images = data.images.filter((i) => i.project === id).map(({ proposals, ...row }) => row);
  const { name, description, labels } = project;
  const files: Entry[] = [
    ["project.json", JSON.stringify({ format: "cota-web-1", name, description, labels, images })],
  ];
  for (const { id } of images) {
    const photo = await read<Blob>(account, `image-${id}`);
    if (!photo) throw new Error(`Image #${id} is missing from this browser.`);
    files.push([`photos/${id}.jpg`, photo]);
  }
  return zip(files);
}
