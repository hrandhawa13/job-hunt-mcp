import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { PAGE } from "./page.js";

const Entry = z.object({
  id: z.string(),
  title: z.string(),
  company: z.string(),
  location: z.string(),
  url: z.string(),
  score: z.number(),
  not_met: z.array(z.string()),
  file: z.string(),
});
export type Entry = z.infer<typeof Entry>;

let queue: Promise<unknown> = Promise.resolve();

/** Agents save drafts in parallel, so updates wait their turn. */
export function addToReview(dir: string, entry: Entry): Promise<string | null> {
  const next = queue.then(() => update(dir, entry));
  queue = next.catch(() => undefined);
  return next;
}

async function update(dir: string, entry: Entry): Promise<string | null> {
  const index = path.join(dir, "index.json");
  let entries: Entry[] = [];
  try {
    entries = z.array(Entry).parse(JSON.parse(await readFile(index, "utf8")));
  } catch (error) {
    // The draft is already saved. Do not replace a list that could not be read.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null;
  }
  entries = [...entries.filter((e) => e.id !== entry.id), entry];
  const jobs = [];
  for (const { file, ...rest } of entries) {
    // Read again each time, so the page shows the user's own edits.
    const draft = await readFile(path.join(dir, path.basename(file)), "utf8").catch(() => null);
    if (draft !== null) jobs.push({ ...rest, draft, status: "review" });
  }
  await replace(index, JSON.stringify(entries, null, 2) + "\n");
  await replace(path.join(dir, "review.html"), renderPage({ can_mark: true, jobs }));
  return "drafts/review.html";
}

export function renderPage(data: unknown): string {
  // Escaping < keeps text from a posting from closing the script tag.
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return PAGE.replace("__DATA__", () => json);
}

async function replace(file: string, text: string): Promise<void> {
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, text);
  await rename(temp, file);
}
