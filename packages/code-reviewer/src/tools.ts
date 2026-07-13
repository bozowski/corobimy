import { tool } from '@openrouter/agent';
import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { ReviewerConfig } from './config.js';

const execFileAsync = promisify(execFile);

/** Truncate long tool output so a single call can't blow the context window. */
function cap(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return (
    text.slice(0, limit) +
    `\n\n… [truncated ${text.length - limit} chars — narrow your query to see more]`
  );
}

/**
 * Resolve a caller-supplied path against the repo root and refuse anything that
 * escapes it. The agent only ever reads inside the repository under review.
 */
function safeResolve(repoRoot: string, requested: string): string {
  const abs = isAbsolute(requested) ? requested : resolve(repoRoot, requested);
  const rel = relative(repoRoot, abs);
  if (rel.startsWith('..') || rel.split(sep).includes('..')) {
    throw new Error(`Path "${requested}" is outside the repository and cannot be accessed.`);
  }
  return abs;
}

/** Run a read-only git command inside the repo, returning combined output. */
async function runGit(repoRoot: string, args: string[], limit: number): Promise<string> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd: repoRoot,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    const out = stdout || stderr || '(no output)';
    return cap(out, limit);
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    return cap(
      `git ${args.join(' ')} failed:\n${e.stderr || e.stdout || e.message || String(err)}`,
      limit,
    );
  }
}

// git subcommands the reviewer is allowed to run — all read-only.
const ALLOWED_GIT = new Set([
  'diff',
  'log',
  'show',
  'status',
  'branch',
  'ls-files',
  'grep',
  'blame',
  'shortlog',
  'rev-parse',
  'merge-base',
]);

export function buildTools(cfg: ReviewerConfig) {
  const limit = cfg.maxToolOutputChars;
  const root = cfg.repoRoot;

  const gitTool = tool({
    name: 'git',
    description:
      'Run a read-only git command in the repository under review. ' +
      'Use this to inspect the change set: e.g. args ["diff","--merge-base","main"] for the branch diff, ' +
      '["log","--oneline","-20"], ["show","<sha>"], ["status"], ["diff","--staged"], ' +
      'or ["grep","-n","<pattern>"]. Only these subcommands are permitted: ' +
      [...ALLOWED_GIT].join(', ') + '.',
    inputSchema: z.object({
      args: z
        .array(z.string())
        .min(1)
        .describe('git arguments, e.g. ["diff","--merge-base","main"]. First element is the subcommand.'),
    }),
    execute: async ({ args }) => {
      const sub = args[0];
      if (!ALLOWED_GIT.has(sub)) {
        return `Refused: "${sub}" is not an allowed read-only git subcommand. Allowed: ${[...ALLOWED_GIT].join(', ')}.`;
      }
      return runGit(root, args, limit);
    },
  });

  const readFileTool = tool({
    name: 'read_file',
    description:
      'Read a UTF-8 text file from the repository. Optionally restrict to a line range ' +
      'to read only the relevant part of a large file.',
    inputSchema: z.object({
      path: z.string().describe('Repo-relative (or absolute, in-repo) path to the file.'),
      startLine: z.number().int().min(1).optional().describe('1-indexed first line to include.'),
      endLine: z.number().int().min(1).optional().describe('1-indexed last line to include.'),
    }),
    execute: async ({ path, startLine, endLine }) => {
      const abs = safeResolve(root, path);
      let content: string;
      try {
        content = await readFile(abs, 'utf8');
      } catch (err) {
        return `Could not read "${path}": ${(err as Error).message}`;
      }
      const lines = content.split('\n');
      const from = startLine ? startLine - 1 : 0;
      const to = endLine ?? lines.length;
      const slice = lines.slice(from, to);
      const numbered = slice.map((l, i) => `${from + i + 1}\t${l}`).join('\n');
      return cap(numbered || '(empty file)', limit);
    },
  });

  const listDirTool = tool({
    name: 'list_dir',
    description: 'List the entries (files and subdirectories) of a directory in the repository.',
    inputSchema: z.object({
      path: z.string().default('.').describe('Repo-relative directory path. Defaults to repo root.'),
    }),
    execute: async ({ path }) => {
      const abs = safeResolve(root, path);
      try {
        const entries = await readdir(abs, { withFileTypes: true });
        const rows = await Promise.all(
          entries
            .filter((e) => e.name !== '.git' && e.name !== 'node_modules' && e.name !== '.venv')
            .map(async (e) => {
              const kind = e.isDirectory() ? 'dir ' : 'file';
              let size = '';
              if (e.isFile()) {
                try {
                  size = ` (${(await stat(resolve(abs, e.name))).size} B)`;
                } catch {
                  /* ignore */
                }
              }
              return `${kind}  ${e.name}${size}`;
            }),
        );
        return cap(rows.sort().join('\n') || '(empty directory)', limit);
      } catch (err) {
        return `Could not list "${path}": ${(err as Error).message}`;
      }
    },
  });

  const grepTool = tool({
    name: 'grep',
    description:
      'Search tracked file contents with a regular expression (via git grep). ' +
      'Returns matching lines with file:line prefixes. Use this to check how code is used elsewhere, ' +
      'find related definitions, or confirm a pattern is/isn\'t repeated.',
    inputSchema: z.object({
      pattern: z.string().describe('A POSIX/PCRE-style regular expression to search for.'),
      pathspec: z
        .string()
        .optional()
        .describe('Optional path or glob to limit the search, e.g. "attractions/" or "*.py".'),
      ignoreCase: z.boolean().default(false),
    }),
    execute: async ({ pattern, pathspec, ignoreCase }) => {
      const args = ['grep', '-n', '-I', '--no-color'];
      if (ignoreCase) args.push('-i');
      args.push('-e', pattern);
      if (pathspec) args.push('--', pathspec);
      const out = await runGit(root, args, limit);
      return out.trim() === '' ? 'No matches.' : out;
    },
  });

  const findFilesTool = tool({
    name: 'find_files',
    description:
      'List files in the repository, optionally filtered by a glob pathspec ' +
      '(e.g. "**/*.py" or "attractions/*"). Includes tracked and untracked-but-not-ignored files.',
    inputSchema: z.object({
      pathspec: z.string().optional().describe('Optional glob, e.g. "**/*.py". Omit to list everything.'),
    }),
    execute: async ({ pathspec }) => {
      const args = ['ls-files', '--cached', '--others', '--exclude-standard'];
      if (pathspec) args.push('--', pathspec);
      const out = await runGit(root, args, limit);
      return out.trim() === '' ? 'No files matched.' : out;
    },
  });

  return [gitTool, readFileTool, listDirTool, grepTool, findFilesTool] as const;
}
