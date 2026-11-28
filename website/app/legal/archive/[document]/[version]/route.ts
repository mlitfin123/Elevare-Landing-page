import fs from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";

type ArchiveContext = { params: Promise<{ document: string; version: string }> };

export async function GET(_request: Request, { params }: ArchiveContext) {
  const { document, version } = await params;
  if (!["terms", "privacy"].includes(document) || !/^\d{4}-\d{2}-\d{2}$/.test(version)) {
    return new Response("Not found", { status: 404 });
  }
  const file = path.join(process.cwd(), "public/legal/archive", document, `${version}.html`);
  try {
    const content = await fs.readFile(file, "utf8");
    return new Response(content, { headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
    } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Response("Not found", { status: 404 });
    throw error;
  }
}
