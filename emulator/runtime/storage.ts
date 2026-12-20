import type { Architecture } from "@/emulator/config/environments";

const ROOT_NAME = "webterm";
const MANIFEST_NAME = "install.json";

export interface InstallManifest {
  readonly version: 1;
  readonly zipName: string;
  readonly installedAt: string;
  readonly files: Readonly<Record<string, number>>;
}

export interface StorageStatus {
  readonly opfsSupported: boolean;
  readonly persisted: boolean;
  readonly usage: number;
  readonly quota: number;
}

export function opfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "storage" in navigator &&
    typeof navigator.storage.getDirectory === "function"
  );
}

async function appDirectory(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(ROOT_NAME, { create: true });
}

export async function archDirectory(
  architecture: Architecture,
  create = true,
): Promise<FileSystemDirectoryHandle> {
  const app = await appDirectory();
  return app.getDirectoryHandle(architecture, { create });
}

export async function readManifest(
  architecture: Architecture,
): Promise<InstallManifest | null> {
  try {
    const directory = await archDirectory(architecture, false);
    const handle = await directory.getFileHandle(MANIFEST_NAME);
    const file = await handle.getFile();
    const parsed: unknown = JSON.parse(await file.text());

    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "version" in parsed &&
      parsed.version === 1
    ) {
      return parsed as InstallManifest;
    }
    return null;
  } catch {
    return null;
  }
}

export async function writeManifest(
  architecture: Architecture,
  manifest: InstallManifest,
): Promise<void> {
  const directory = await archDirectory(architecture);
  const handle = await directory.getFileHandle(MANIFEST_NAME, { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(manifest));
  await writable.close();
}

/** Deletes everything stored for one architecture (disk, kernel, initrd). */
export async function deleteArchitecture(
  architecture: Architecture,
): Promise<void> {
  const app = await appDirectory();
  try {
    await app.removeEntry(architecture, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError")) {
      throw error;
    }
  }
}

export async function requestPersistence(): Promise<boolean> {
  if (!opfsSupported() || !navigator.storage.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

export async function storageStatus(): Promise<StorageStatus> {
  if (!opfsSupported()) {
    return { opfsSupported: false, persisted: false, usage: 0, quota: 0 };
  }
  const estimate = await navigator.storage.estimate();
  return {
    opfsSupported: true,
    persisted: await navigator.storage.persisted(),
    usage: estimate.usage ?? 0,
    quota: estimate.quota ?? 0,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`;
}
