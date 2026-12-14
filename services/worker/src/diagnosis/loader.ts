import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { RuleSchema, type Rule } from "./rule-schema.js";

export class RuleFileError extends Error {
  override name = "RuleFileError";
}

/** Loads and validates every rule file. Any problem stops startup with a message naming the file. */
export function loadRules(dir: string): Rule[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();
  if (files.length === 0) throw new RuleFileError(`no rule files found in ${dir}`);

  const rules: Rule[] = [];
  const problems: string[] = [];
  for (const file of files) {
    let data: unknown;
    try {
      data = parse(readFileSync(path.join(dir, file), "utf8"));
    } catch (err) {
      problems.push(
        `${file}: not valid YAML (${err instanceof Error ? err.message.split("\n")[0] : String(err)})`,
      );
      continue;
    }
    const parsed = RuleSchema.safeParse(data);
    if (!parsed.success) {
      for (const issue of parsed.error.issues)
        problems.push(`${file}: ${issue.path.join(".") || "(file)"}: ${issue.message}`);
      continue;
    }
    if (`${parsed.data.id}.yaml` !== file && `${parsed.data.id}.yml` !== file) {
      problems.push(`${file}: id "${parsed.data.id}" must match the file name`);
      continue;
    }
    rules.push(parsed.data);
  }
  if (problems.length > 0)
    throw new RuleFileError(`Invalid diagnosis rules:\n  - ${problems.join("\n  - ")}`);
  return rules;
}
