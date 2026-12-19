import { statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const allowedExtensions = new Set(['.html', '.htm', '.xhtml', '.pdf', '.svg', '.txt', '.mhtml']);
const schemePattern = /^[a-z][a-z\d+.-]*:/i;

/** Convert only existing local document paths from OS-provided argv into file URLs. */
export function localFileUrlsFromArgs(args: string[], workingDirectory = process.cwd()): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const argument of args) {
    const value = argument;
    const windowsDrivePath = /^[a-z]:[\\/]/i.test(value);
    if (!value || (schemePattern.test(value) && !windowsDrivePath)) continue;
    const resolved = path.resolve(workingDirectory, value);
    if (!allowedExtensions.has(path.extname(resolved).toLowerCase())) continue;
    try {
      if (!statSync(resolved).isFile()) continue;
    } catch {
      continue;
    }
    const url = pathToFileURL(resolved).href;
    if (!seen.has(url)) {
      seen.add(url);
      results.push(url);
    }
  }
  return results;
}
