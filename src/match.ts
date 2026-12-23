import { z } from "zod";
import type { Resume } from "./resume.js";
import { contains, norm } from "./text.js";

export const Requirement = z.object({
  text: z.string().min(3).max(300),
  kind: z.enum(["must", "nice"]).describe("must if required, nice if preferred"),
  status: z.enum(["met", "partial", "missing"]).describe("met only if the resume shows it directly"),
  evidence: z.array(z.string().max(400)).max(4).describe("Passages copied exactly from the resume, each from one line. Empty if missing"),
  keywords: z.array(z.string().max(60)).max(6).describe("Technologies or terms this requirement names"),
});
export type Requirement = z.infer<typeof Requirement>;

export const Draft = z.object({
  summary: z.array(z.string().min(10).max(220)).min(3).max(6),
  skills: z.array(z.string().max(60)).min(3).max(40).describe("Names exactly as the resume writes them"),
  roles: z
    .array(z.object({ company: z.string(), bullets: z.array(z.string().min(10).max(220)).min(1).max(7) }))
    .min(1)
    .describe("Every employer once, in the resume's order"),
});
export type Draft = z.infer<typeof Draft>;

/** The model proposes and this decides: a claim without a real quote counts as missing. */
export function assess(requirements: Requirement[], resume: Resume) {
  const career = resume.career.split("\n").map(norm);
  const rejected: string[] = [];
  let earned = 0;
  let possible = 0;
  const checked = requirements.map((r) => {
    const evidence = r.evidence.filter((quote) => {
      const q = norm(quote);
      return q.length >= 3 && career.some((line) => line.includes(q));
    });
    let status = r.status;
    if (status !== "missing" && !evidence.length) {
      status = "missing";
      rejected.push(r.text);
    }
    const weight = r.kind === "must" ? 2 : 1;
    possible += weight;
    earned += weight * (status === "met" ? 1 : status === "partial" ? 0.5 : 0);
    return { ...r, status, evidence };
  });
  // A gap is a named term that the resume does not contain anywhere.
  const gaps = [...new Set(checked.filter((r) => r.status === "missing").flatMap((r) => r.keywords))].filter((k) => norm(k) && !contains(resume.career, k));
  return { score: Math.round((1000 * earned) / possible) / 10, requirements: checked, rejected, gaps };
}

/** Checks that need no judgment. A person still has to read the wording. */
export function problems(draft: Draft, resume: Resume, gaps: string[]): string[] {
  const found = draft.skills.filter((s) => !contains(resume.career, s)).map((s) => `Skill "${s}" is not in the resume.`);
  for (const line of [...draft.summary, ...draft.roles.flatMap((r) => r.bullets)]) {
    for (const number of line.match(/\d+(?:[.,]\d+)*/g) ?? []) {
      const escaped = number.replace(/[.]/g, "\\.");
      if (!new RegExp(`(?<![\\d.,])${escaped}(?!\\d|[.,]\\d)`).test(resume.career)) found.push(`Number ${number} is not in the resume: "${line}"`);
    }
    for (const gap of gaps) if (contains(line, gap)) found.push(`"${gap}" is a gap, but the draft mentions it: "${line}"`);
  }
  const wanted = resume.roles.map((r) => r.company);
  if (JSON.stringify(draft.roles.map((r) => r.company)) !== JSON.stringify(wanted)) {
    found.push(`Roles must be exactly these companies, in this order: ${wanted.join("; ")}`);
  }
  return found;
}

/** Name, contact details, titles, dates and education come from the resume, never from the model. */
export function render(draft: Draft, resume: Resume): string {
  const roles = resume.roles.map((r, i) => `### ${r.title} - ${r.company}\n${r.dates}\n\n${draft.roles[i]!.bullets.map((b) => `- ${b}`).join("\n")}`);
  return [
    `# ${resume.name}`,
    resume.contact,
    `## Summary\n\n${draft.summary.map((s) => `- ${s}`).join("\n")}`,
    `## Skills\n\n${draft.skills.join(", ")}`,
    `## Experience\n\n${roles.join("\n\n")}`,
    `## Education\n\n${resume.education}`,
  ].join("\n\n") + "\n";
}
