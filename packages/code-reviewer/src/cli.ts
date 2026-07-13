#!/usr/bin/env -S npx tsx
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadConfig } from './config.js';
import { runReview } from './agent.js';

interface CliArgs {
  base?: string;
  commit?: string;
  staged: boolean;
  working: boolean;
  out?: string;
  quiet: boolean;
  instruction?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { staged: false, working: false, quiet: false };
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--base':
        args.base = argv[++i];
        break;
      case '--commit':
        args.commit = argv[++i];
        break;
      case '--staged':
        args.staged = true;
        break;
      case '--working':
        args.working = true;
        break;
      case '--out':
        args.out = argv[++i];
        break;
      case '--quiet':
      case '-q':
        args.quiet = true;
        break;
      case '--help':
      case '-h':
        printHelp();
        process.exit(0);
        break;
      default:
        rest.push(a);
    }
  }
  if (rest.length) args.instruction = rest.join(' ');
  return args;
}

function printHelp(): void {
  console.log(`
corobimy code reviewer — a senior-engineer review agent (OpenRouter Agent SDK)

Usage:
  npm run review -- [options] ["free-form review instruction"]

Options:
  --base <ref>     Review this branch's changes vs <ref> (default: main)
  --commit <sha>   Review a single commit
  --staged         Review staged changes only
  --working        Review uncommitted working-tree changes
  --out <file>     Also write the review to <file>
  -q, --quiet      Suppress the tool-activity progress log
  -h, --help       Show this help

Examples:
  npm run review
  npm run review -- --base origin/main
  npm run review -- --commit b72c1bc
  npm run review -- --working "focus on the auth changes in accounts/"
`);
}

/** Turn CLI flags into the natural-language task the agent receives. */
function buildTask(args: CliArgs): string {
  if (args.instruction && !args.base && !args.commit && !args.staged && !args.working) {
    return args.instruction;
  }
  let scope: string;
  if (args.commit) {
    scope = `Review the single commit ${args.commit}. Start with git ["show","${args.commit}"].`;
  } else if (args.staged) {
    scope = 'Review the staged changes. Start with git ["diff","--staged"].';
  } else if (args.working) {
    scope = 'Review the uncommitted working-tree changes. Start with git ["diff"].';
  } else {
    const base = args.base ?? 'main';
    scope = `Review the changes on the current branch compared to ${base}. Start with git ["diff","--merge-base","${base}"].`;
  }
  if (args.instruction) scope += `\n\nAdditional focus from the reviewer: ${args.instruction}`;
  return scope;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  let cfg;
  try {
    cfg = loadConfig();
  } catch (err) {
    console.error(`\n✗ ${(err as Error).message}\n`);
    process.exit(1);
  }

  const task = buildTask(args);

  console.error(`\n🔎 corobimy code review`);
  console.error(`   model: ${cfg.model}`);
  console.error(`   repo:  ${cfg.repoRoot}`);
  if (!args.quiet) console.error(`   working…`);

  const { text, usage } = await runReview(cfg, task, {
    onProgress: args.quiet ? undefined : (line) => console.error(line),
  });

  console.error(`\n${'─'.repeat(72)}\n`);
  // The review itself goes to stdout so it can be piped/redirected cleanly.
  console.log(text);

  if (usage && !args.quiet) {
    console.error(`\n${'─'.repeat(72)}`);
    console.error(`tokens: ${JSON.stringify(usage)}`);
  }

  if (args.out) {
    const outPath = resolve(args.out);
    await writeFile(outPath, text, 'utf8');
    console.error(`\n📝 written to ${outPath}`);
  }
}

main().catch((err) => {
  console.error(`\n✗ Review failed: ${err?.stack || err}`);
  process.exit(1);
});
