import { readFile } from "node:fs/promises";
import path from "node:path";
import { ToolError } from "./errors.js";

export interface Role {
  title: string;
  company: string;
  dates: string;
}
export interface Resume {
  name: string;
  contact: string;
  roles: Role[];
  education: string;
  /** Everything the model may see and quote: the resume without contact details. */
  career: string;
}

export async function loadResume(home: string): Promise<Resume> {
  let text: string;
  try {
    text = await readFile(path.join(home, "resume.md"), "utf8");
  } catch {
    throw new ToolError("no_resume", "There is no resume.md in the job hunt folder.", "Ask the user to copy example/resume.md and fill it in.");
  }
  return parseResume(text, new Date().getFullYear());
}

export function parseResume(text: string, year: number): Resume {
  const lines = text.replace(/\r\n?/g, "\n");
  const name = /^# (.+)$/m.exec(lines)?.[1]?.trim();
  const sections = new Map<string, string>();
  for (const part of lines.split(/^## /m).slice(1)) {
    const end = part.indexOf("\n");
    if (end > 0) sections.set(part.slice(0, end).trim().toLowerCase(), part.slice(end + 1).trim());
  }
  const experience = sections.get("experience");
  if (!name || !experience) throw bad("It needs a name heading and an Experience section.");
  const roles = experience.split(/^### /m).slice(1).map((block): Role => {
    const heading = block.split("\n")[0] ?? "";
    const at = heading.lastIndexOf(" - ");
    const dates = /^Dates:\s*(.+)$/m.exec(block)?.[1]?.trim();
    if (at < 0 || !dates || !/\d{4}/.test(dates)) throw bad(`The role "${heading}" needs the form "Title - Company" and a Dates line with years.`);
    return { title: heading.slice(0, at).trim(), company: heading.slice(at + 3).trim(), dates };
  });
  if (!roles.length) throw bad("The Experience section has no roles.");
  const start = Math.min(...roles.map((r) => Number(/\d{4}/.exec(r.dates)![0])));
  const visible = [...sections].filter(([key]) => key !== "contact").map(([key, body]) => `## ${key[0]!.toUpperCase()}${key.slice(1)}\n${body}`);
  return {
    name,
    contact: (sections.get("contact") ?? "").split("\n").map((l) => l.trim()).filter(Boolean).join(" | "),
    roles,
    education: sections.get("education") ?? "",
    // No single line of a resume states the total, so work it out once, here.
    career: [`Total professional experience: about ${year - start} years, ${start} to ${year}.`, ...visible].join("\n\n"),
  };
}

function bad(detail: string): ToolError {
  return new ToolError("bad_resume", `resume.md could not be read. ${detail}`, "Ask the user to follow the layout of example/resume.md.");
}
