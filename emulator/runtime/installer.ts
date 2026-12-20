import {
  HttpRangeReader,
  HttpReader,
  ZipReader,
  type Entry,
  type FileEntry,
} from "@zip.js/zip.js";
import {
  PACKAGE_FILES,
  type Architecture,
  type PackageFile,
} from "@/emulator/config/environments";
import {
  archDirectory,
  deleteArchitecture,
  formatBytes,
  writeManifest,
} from "@/emulator/runtime/storage";

export interface InstallProgress {
  readonly phase: "locating" | "extracting" | "finalizing";
  readonly file: string;
  readonly loadedBytes: number;
  readonly totalBytes: number;
}

interface RootfsLocation {
  readonly name: string;
  readonly size: number;
  readonly url: string;
}

function isRootfsLocation(value: unknown): value is RootfsLocation {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "size" in value &&
    typeof value.size === "number" &&
    "url" in value &&
    typeof value.url === "string"
  );
}

function isFileEntry(entry: Entry): entry is FileEntry {
  return !entry.directory;
}

function findEntry(
  entries: readonly FileEntry[],
  packageFile: PackageFile,
): FileEntry | undefined {
  const candidates: readonly string[] = packageFile.matches;
  return entries.find((entry) => {
    const base = entry.filename.split("/").pop()?.toLowerCase() ?? "";
    return candidates.includes(base);
  });
}

async function locateZip(architecture: Architecture): Promise<RootfsLocation> {
  const response = await fetch(`/api/rootfs/${architecture}`, {
    cache: "no-store",
  });
  const body: unknown = await response.json();

  if (!response.ok || !isRootfsLocation(body)) {
    const reason =
      typeof body === "object" && body !== null && "error" in body
        ? String(body.error)
        : `HTTP ${response.status}`;
    throw new Error(`Could not find the Debian package: ${reason}`);
  }
  return body;
}

async function openZip(url: string): Promise<ZipReader<unknown>> {
  // Range reads let zip.js seek to each entry instead of buffering the zip.
  const probe = await fetch(url, { headers: { Range: "bytes=0-0" } });
  const rangeSupported = probe.status === 206;
  await probe.body?.cancel();

  if (rangeSupported) {
    return new ZipReader(new HttpRangeReader(url));
  }
  return new ZipReader(new HttpReader(url));
}

/**
 * Streams debian-<arch>.zip from the server into OPFS. Entries are piped
 * straight into OPFS writable streams, so memory use stays bounded no matter
 * how large debian.img is.
 */
export async function installEnvironment(
  architecture: Architecture,
  onProgress: (progress: InstallProgress) => void,
  signal: AbortSignal,
): Promise<void> {
  onProgress({ phase: "locating", file: "", loadedBytes: 0, totalBytes: 0 });

  const location = await locateZip(architecture);
  const reader = await openZip(location.url);

  try {
    const entries = (await reader.getEntries()).filter(isFileEntry);

    const selected = PACKAGE_FILES.map((packageFile) => {
      const entry = findEntry(entries, packageFile);
      if (!entry) {
        throw new Error(
          `${location.name} does not contain ${packageFile.opfsName}.`,
        );
      }
      return { packageFile, entry };
    });

    const totalBytes = selected.reduce(
      (sum, item) => sum + item.entry.uncompressedSize,
      0,
    );

    if (navigator.storage.estimate) {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      if (quota > 0 && quota - usage < totalBytes) {
        throw new Error(
          `Not enough browser storage: ${formatBytes(totalBytes)} needed, ` +
            `${formatBytes(Math.max(quota - usage, 0))} available.`,
        );
      }
    }

    // Start clean so a half-written earlier attempt can never be booted.
    await deleteArchitecture(architecture);
    const directory = await archDirectory(architecture);

    let completedBytes = 0;
    const sizes: Record<string, number> = {};

    for (const { packageFile, entry } of selected) {
      const fileHandle = await directory.getFileHandle(packageFile.opfsName, {
        create: true,
      });
      const writable = await fileHandle.createWritable();

      await entry.getData(writable, {
        signal,
        onprogress: async (loaded) => {
          onProgress({
            phase: "extracting",
            file: packageFile.opfsName,
            loadedBytes: completedBytes + loaded,
            totalBytes,
          });
        },
      });

      completedBytes += entry.uncompressedSize;
      sizes[packageFile.opfsName] = entry.uncompressedSize;
    }

    onProgress({
      phase: "finalizing",
      file: "",
      loadedBytes: totalBytes,
      totalBytes,
    });

    await writeManifest(architecture, {
      version: 1,
      zipName: location.name,
      installedAt: new Date().toISOString(),
      files: sizes,
    });
  } catch (error) {
    await deleteArchitecture(architecture).catch(() => undefined);
    throw error;
  } finally {
    await reader.close();
  }
}
