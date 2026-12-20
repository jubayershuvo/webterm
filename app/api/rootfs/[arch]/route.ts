import { promises as fs } from "node:fs";
import path from "node:path";
import { isArchitecture } from "@/emulator/config/environments";

/**
 * Finds public/rootfs/<arch>/debian-*.zip so the browser does not need to know
 * the exact (versioned) file name.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ arch: string }> },
): Promise<Response> {
  const { arch } = await context.params;

  if (!isArchitecture(arch)) {
    return Response.json({ error: "Unknown architecture." }, { status: 404 });
  }

  const directory = path.join(process.cwd(), "public", "rootfs", arch);

  let names: string[];
  try {
    names = await fs.readdir(directory);
  } catch {
    return Response.json(
      { error: `public/rootfs/${arch}/ does not exist.` },
      { status: 404 },
    );
  }

  const zips = names
    .filter((name) => /^debian-.*\.zip$/i.test(name))
    .sort()
    .reverse();

  if (zips.length === 0) {
    return Response.json(
      { error: `No debian-*.zip found in public/rootfs/${arch}/.` },
      { status: 404 },
    );
  }

  const name = zips[0];
  const stat = await fs.stat(path.join(directory, name));

  return Response.json(
    { name, size: stat.size, url: `/rootfs/${arch}/${encodeURIComponent(name)}` },
    { headers: { "Cache-Control": "no-store" } },
  );
}
