/** The public name is not chosen yet; it comes from NEXT_PUBLIC_APP_NAME (see CLAUDE.md). */
export function appName(env: Record<string, string | undefined> = process.env): string {
  return env.NEXT_PUBLIC_APP_NAME?.trim() || "Blackbox";
}
