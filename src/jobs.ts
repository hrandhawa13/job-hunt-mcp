import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ToolError } from "./errors.js";
import { clean, htmlToText, label } from "./text.js";

const slug = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const Config = z.object({
  threshold: z.number().min(0).max(100).default(80),
  titles: z.array(z.string()).default([]),
  exclude_titles: z.array(z.string()).default([]),
  locations: z.array(z.string()).default([]),
  sources: z
    .object({ greenhouse: z.array(slug).default([]), lever: z.array(slug).default([]), ashby: z.array(slug).default([]) })
    .prefault({}),
  /** A local file of jobs, used by the example and the evals. */
  demo_feed: z.string().regex(/^[\w-]+\.json$/).optional(),
});
export type Config = z.infer<typeof Config>;

export interface Job {
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  text: string;
  posted: string | null;
}

export async function loadConfig(home: string): Promise<Config> {
  try {
    return Config.parse(JSON.parse(await readFile(path.join(home, "config.json"), "utf8")));
  } catch {
    throw new ToolError("bad_config", "config.json is missing or not valid.", "Ask the user to copy example/config.json and edit it.");
  }
}

// Public job feeds that companies publish for this purpose. The host is fixed, so a posting cannot send requests elsewhere.
const FEEDS = {
  greenhouse: (c: string) => `https://boards-api.greenhouse.io/v1/boards/${c}/jobs?content=true`,
  lever: (c: string) => `https://api.lever.co/v0/postings/${c}?mode=json`,
  ashby: (c: string) => `https://api.ashbyhq.com/posting-api/job-board/${c}`,
};
type Source = keyof typeof FEEDS;

const opt = z.string().nullish();
const Greenhouse = z.object({
  jobs: z.array(z.object({ id: z.number(), title: z.string(), absolute_url: z.string(), content: opt, first_published: opt, company_name: opt, location: z.object({ name: opt }).nullish() })),
});
const Lever = z.array(
  z.object({
    id: z.string(), text: z.string(), hostedUrl: z.string(), createdAt: z.number().nullish(), descriptionPlain: opt,
    categories: z.object({ location: opt, allLocations: z.array(z.string()).nullish() }).nullish(),
    lists: z.array(z.object({ text: opt, content: opt })).nullish(),
  }),
);
const Ashby = z.object({
  jobs: z.array(
    z.object({
      id: z.string(), title: z.string(), jobUrl: z.string(), location: opt, publishedAt: opt, descriptionPlain: opt, descriptionHtml: opt,
      isListed: z.boolean().nullish(), secondaryLocations: z.array(z.object({ location: opt })).nullish(),
    }),
  ),
});

export function parseFeed(source: Source, company: string, data: unknown): Job[] {
  const job = (id: string | number, title: string, name: string, places: Array<string | null | undefined>, url: string, text: string, posted: string | null): Job => ({
    id: `${source}-${company}-${id}`,
    title: label(title),
    company: label(name),
    location: label(places.filter(Boolean).join("; ")),
    url: url.startsWith("https://") ? label(url, 500) : "",
    text: clean(text).trim(),
    posted,
  });
  if (source === "greenhouse") {
    return Greenhouse.parse(data).jobs.map((j) => job(j.id, j.title, j.company_name ?? company, [j.location?.name], j.absolute_url, htmlToText(j.content ?? ""), j.first_published ?? null));
  }
  if (source === "lever") {
    return Lever.parse(data).map((j) => {
      const lists = (j.lists ?? []).map((l) => `${l.text ?? ""}\n${htmlToText(l.content ?? "")}`);
      const places = j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location];
      return job(j.id, j.text, company, places, j.hostedUrl, [j.descriptionPlain ?? "", ...lists].join("\n\n"), j.createdAt ? new Date(j.createdAt).toISOString() : null);
    });
  }
  return Ashby.parse(data)
    .jobs.filter((j) => j.isListed !== false)
    .map((j) => job(j.id, j.title, company, [j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)], j.jobUrl, j.descriptionPlain ?? htmlToText(j.descriptionHtml ?? ""), j.publishedAt ?? null));
}

export function matches(job: Job, config: Config, now: number, hours: number): boolean {
  const any = (words: string[], text: string) => words.some((w) => text.toLowerCase().includes(w.toLowerCase()));
  const posted = job.posted ? Date.parse(job.posted) : NaN;
  return (
    now - posted <= hours * 3_600_000 &&
    (!config.titles.length || any(config.titles, job.title)) &&
    !any(config.exclude_titles, job.title) &&
    (!config.locations.length || any(config.locations, job.location))
  );
}

export async function findJobs(home: string, config: Config, hours: number, fetcher: typeof fetch) {
  if (config.demo_feed) {
    const raw = JSON.parse(await readFile(path.join(home, config.demo_feed), "utf8")) as Array<Omit<Job, "posted">>;
    return { jobs: raw.map((j) => ({ ...j, text: clean(j.text), posted: null })), checked: raw.length, failed: [] as string[] };
  }
  const targets = (Object.keys(FEEDS) as Source[]).flatMap((s) => config.sources[s].map((company) => [s, company] as const));
  if (!targets.length) throw new ToolError("no_sources", "config.json lists no companies.", "Ask the user which companies to follow.");
  const found: Job[] = [];
  const failed: string[] = [];
  const queue = [...targets];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [source, company] = next;
      try {
        const response = await fetcher(FEEDS[source](company), { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "job-hunt-mcp/0.1" } });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        found.push(...parseFeed(source, company, await response.json()));
      } catch {
        failed.push(`${source}/${company}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  const now = Date.now();
  // Companies often post the same role once per city.
  const unique = new Map(found.filter((j) => matches(j, config, now, hours)).map((j) => [`${j.company}|${j.title}`.toLowerCase(), j]));
  return { jobs: [...unique.values()], checked: found.length, failed };
}
