import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

export const flawSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['below-the-fold', 'late-validation', 'unexplained-disabled', 'low-contrast']),
  description: z.string().min(1),
  expectedSignals: z.array(z.enum(['dead-click', 'disabled-click', 'rage-click', 'backtrack', 'loop', 'scroll-thrash', 'error-repeat', 'dwell', 'give-up'])).min(1),
  colors: z.object({ foreground: z.string(), background: z.string() }).optional(),
  axeRule: z.string().optional(),
});

export const fixtureManifestSchema = z.object({
  app: z.string().min(1),
  task: z.string().min(1),
  flaws: z.array(flawSchema).min(1),
});

export type FixtureFlaw = z.infer<typeof flawSchema>;
export type FixtureManifest = z.infer<typeof fixtureManifestSchema>;

/** Load every `<root>/<app>/flaws.json` manifest, validated, sorted by app name. */
export async function loadFixtureManifests(root: string): Promise<FixtureManifest[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const manifests: FixtureManifest[] = [];
  for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(root, entry.name, 'flaws.json');
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      continue;
    }
    const parsed = fixtureManifestSchema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error(`Invalid fixture manifest ${path}: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
    if (parsed.data.app !== entry.name) throw new Error(`Fixture ${path} declares app "${parsed.data.app}" but lives in "${entry.name}"`);
    manifests.push(parsed.data);
  }
  return manifests;
}
