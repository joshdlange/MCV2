import { priorities } from "./holiday";
import { z } from "zod";
export const ballot = z
  .object({
    choices: z
      .array(
        z
          .number()
          .int()
          .min(0)
          .max(priorities.length - 1),
      )
      .min(1)
      .max(3)
      .refine((a) => new Set(a).size === a.length),
    suggestion: z
      .string()
      .max(750)
      .transform((value) =>
        value.replace(/[\u0000-\u001f\u007f<>]/g, " ").trim(),
      ),
  })
  .strict();
export function rankVotes(rows: { choices: number[] }[]) {
  return priorities
    .map(([name], i) => {
      const count = rows.filter((row) => row.choices.includes(i)).length;
      return {
        name,
        count,
        percent: rows.length
          ? Math.round((1000 * count) / rows.length) / 10
          : 0,
      };
    })
    .sort((a, b) => b.count - a.count);
}
export function exportFeedback(messages: string[]) {
  return [
    "Suggestion",
    ...messages.map(
      (t) =>
        '"' +
        (/^[\s\uFEFF]*[=+@-]/.test(t) ? "'" : "") +
        t.replace(/"/g, '""') +
        '"',
    ),
  ].join("\r\n");
}
