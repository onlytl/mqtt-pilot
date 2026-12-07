#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

interface CliOptions {
  targetArg: string;
  push: boolean;
  dryRun: boolean;
  skipTests: boolean;
  allowBranch: boolean;
}

function printUsage(): void {
  console.log(`Usage: bun run release <patch|minor|major|X.Y.Z> [options]

Options:
  --push          Push commit and annotated tag (git push origin HEAD --follow-tags)
  --dry-run       Preview planned version updates and git operations without writing files
  --skip-tests    Skip typecheck, bun test, build:web, and go test before tagging
  --allow-branch  Allow running from a branch other than main
  -h, --help      Show this help message`);
}

function parseArgs(argv: string[]): CliOptions {
  let targetArg = "";
  let push = false;
  let dryRun = false;
  let skipTests = false;
  let allowBranch = false;

  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") {
      printUsage();
      process.exit(0);
    } else if (arg === "--push") {
      push = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--skip-tests") {
      skipTests = true;
    } else if (arg === "--allow-branch") {
      allowBranch = true;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!targetArg) {
      targetArg = arg;
    } else {
      throw new Error(`Unexpected extra argument: ${arg}`);
    }
  }

  if (!targetArg) {
    printUsage();
    throw new Error("Missing release version or bump kind (patch | minor | major | X.Y.Z).");
  }

  return { targetArg, push, dryRun, skipTests, allowBranch };
}

function resolveVersion(current: string, targetArg: string): string {
  const cleanCurrent = current.trim().replace(/^v/, "");
  const parts = cleanCurrent.split(".").map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`Invalid current package.json version: "${current}"`);
  }
  const [maj, min, pat] = parts;

  if (targetArg === "patch") return `${maj}.${min}.${pat + 1}`;
  if (targetArg === "minor") return `${maj}.${min + 1}.0`;
  if (targetArg === "major") return `${maj + 1}.0.0`;

  const explicit = targetArg.trim().replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(explicit)) {
    throw new Error(`Invalid version "${targetArg}". Expected patch | minor | major | X.Y.Z.`);
  }
  return explicit;
}

function runCommand(
  cmd: string,
  args: string[],
  options?: { env?: Record<string, string | undefined>; capture?: boolean },
): string {
  const result = spawnSync(cmd, args, {
    cwd: process.cwd(),
    env: options?.env ? { ...process.env, ...options.env } : process.env,
    encoding: "utf8",
    stdio: options?.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const stderr = options?.capture && result.stderr ? `\n${result.stderr.trim()}` : "";
    throw new Error(`Command failed (${result.status}): ${cmd} ${args.join(" ")}${stderr}`);
  }
  return options?.capture ? (result.stdout ?? "").trim() : "";
}

function updatePackageJson(filePath: string, version: string): string {
  const raw = fs.readFileSync(filePath, "utf8");
  const pkg = JSON.parse(raw) as Record<string, unknown>;
  pkg.version = version;
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function updateMainGo(filePath: string, version: string): string {
  const raw = fs.readFileSync(filePath, "utf8");
  const pattern = /(appVersion\s*=\s*")([^"]*)(")/;
  if (!pattern.test(raw)) {
    throw new Error(`Could not find appVersion declaration in ${filePath}`);
  }
  return raw.replace(pattern, `$1${version}$3`);
}

function updateReadmeBadge(filePath: string, version: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  const next = raw.replace(/version-v[0-9]+\.[0-9]+\.[0-9]+-blue\.svg/g, `version-v${version}-blue.svg`);
  return next;
}

function getCommitsSinceLastTag(): string[] {
  let range = "HEAD";
  try {
    const lastTag = runCommand("git", ["describe", "--tags", "--abbrev=0"], { capture: true });
    if (lastTag) {
      range = `${lastTag}..HEAD`;
    }
  } catch {
    range = "HEAD";
  }

  try {
    const log = runCommand("git", ["log", range, "--no-merges", "--pretty=format:- %s"], {
      capture: true,
    });
    return log
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("- chore(release):"));
  } catch {
    return [];
  }
}

function updateChangelog(filePath: string, version: string, today: string): string {
  const normalizedRaw = fs.existsSync(filePath)
    ? fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n")
    : "# Changelog\n\n## [Unreleased]\n";

  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const existingReleasePattern = new RegExp(`^## \\s*(?:\\[${escaped}\\]|${escaped})(?:\\s.*)?$`, "m");
  if (existingReleasePattern.test(normalizedRaw)) {
    return normalizedRaw;
  }

  const unreleasedHeading = /^## \[Unreleased\][ \t]*$/m;
  const match = unreleasedHeading.exec(normalizedRaw);
  if (match) {
    const startAfterHeading = match.index + match[0].length;
    const rest = normalizedRaw.slice(startAfterHeading);
    const nextSectionOffset = rest.search(/^## /m);
    const unreleasedBody = (nextSectionOffset === -1 ? rest : rest.slice(0, nextSectionOffset)).trim();
    const tail = nextSectionOffset === -1 ? "" : `\n${rest.slice(nextSectionOffset).trimStart()}`;

    let releaseBody = unreleasedBody;
    if (!releaseBody) {
      const commits = getCommitsSinceLastTag();
      releaseBody = commits.length > 0 ? `### Changes\n${commits.join("\n")}` : "### Changes\n- Maintenance release.";
    }

    const prefix = normalizedRaw.slice(0, match.index);
    return `${prefix}## [Unreleased]\n\n## [${version}] - ${today}\n\n${releaseBody}\n${tail}`.replace(
      /\n{3,}/g,
      "\n\n",
    );
  }

  const commits = getCommitsSinceLastTag();
  const body = commits.length > 0 ? `### Changes\n${commits.join("\n")}` : "### Changes\n- Maintenance release.";
  return `# Changelog\n\n## [Unreleased]\n\n## [${version}] - ${today}\n\n${body}\n\n${normalizedRaw.replace(/^# Changelog\s*/i, "")}`;
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const pkgPath = path.join(root, "package.json");
  const mainGoPath = path.join(root, "main.go");
  const changelogPath = path.join(root, "CHANGELOG.md");
  const readmePath = path.join(root, "README.md");
  const readmeZhPath = path.join(root, "README.zh-CN.md");

  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: string };
  const currentVersion = pkg.version ?? "0.1.0";
  const nextVersion = resolveVersion(currentVersion, opts.targetArg);
  const tagName = `v${nextVersion}`;
  const today = new Date().toISOString().slice(0, 10);

  if (nextVersion === currentVersion) {
    throw new Error(`Target version (${nextVersion}) matches current version.`);
  }

  const branch = runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"], { capture: true });
  if (branch !== "main" && !opts.allowBranch) {
    if (opts.dryRun) {
      console.warn(`[dry-run] Warning: current branch is "${branch}", expected "main" (pass --allow-branch to override).`);
    } else {
      throw new Error(`Releases should run from "main" (current branch: "${branch}"). Pass --allow-branch to override.`);
    }
  }

  const status = runCommand("git", ["status", "--porcelain"], { capture: true });
  if (status && !opts.dryRun) {
    throw new Error("Working tree has uncommitted changes. Commit or stash them before running release.");
  }

  const existingTag = runCommand("git", ["tag", "-l", tagName], { capture: true });
  if (existingTag === tagName) {
    throw new Error(`Git tag "${tagName}" already exists.`);
  }

  const nextPkg = updatePackageJson(pkgPath, nextVersion);
  const nextMainGo = updateMainGo(mainGoPath, nextVersion);
  const nextChangelog = updateChangelog(changelogPath, nextVersion, today);
  const nextReadme = updateReadmeBadge(readmePath, nextVersion);
  const nextReadmeZh = updateReadmeBadge(readmeZhPath, nextVersion);

  console.log(`Release plan: ${currentVersion} -> ${nextVersion} (tag ${tagName})`);
  if (opts.dryRun) {
    if (status) {
      console.log("[dry-run] Note: working tree currently has uncommitted changes (allowed in dry-run).");
    }
    console.log("[dry-run] Would update: package.json, main.go, CHANGELOG.md, README.md, README.zh-CN.md");
    if (!opts.skipTests) {
      console.log("[dry-run] Would run checks: typecheck, bun test, build:web, go test");
    }
    console.log(`[dry-run] Would commit: chore(release): ${tagName}`);
    console.log(`[dry-run] Would create annotated tag: ${tagName}`);
    console.log(
      opts.push
        ? `[dry-run] Would push: git push origin HEAD --follow-tags`
        : `[dry-run] Next step after release commit: git push origin HEAD --follow-tags`,
    );
    return;
  }

  if (!opts.skipTests) {
    console.log("Running verification suite before release...");
    runCommand("bun", ["run", "typecheck"]);
    runCommand("bun", ["test"]);
    runCommand("bun", ["run", "build:web"]);
    runCommand("go", ["test", "-count=1", "./..."], { env: { CGO_ENABLED: "0" } });
  }

  fs.writeFileSync(pkgPath, nextPkg, "utf8");
  fs.writeFileSync(mainGoPath, nextMainGo, "utf8");
  fs.writeFileSync(changelogPath, nextChangelog, "utf8");
  if (nextReadme !== null) fs.writeFileSync(readmePath, nextReadme, "utf8");
  if (nextReadmeZh !== null) fs.writeFileSync(readmeZhPath, nextReadmeZh, "utf8");

  const filesToStage = ["package.json", "main.go", "CHANGELOG.md"];
  if (nextReadme !== null) filesToStage.push("README.md");
  if (nextReadmeZh !== null) filesToStage.push("README.zh-CN.md");

  runCommand("git", ["add", ...filesToStage]);
  runCommand("git", ["commit", "-m", `chore(release): ${tagName}`]);
  runCommand("git", ["tag", "-a", tagName, "-m", `MQTT Pilot ${tagName}`]);

  console.log(`\nCreated release commit and tag ${tagName}.`);
  if (opts.push) {
    runCommand("git", ["push", "origin", "HEAD", "--follow-tags"]);
    console.log("Pushed commit and tag to origin. GitHub Actions Release workflow is now triggered.");
  } else {
    console.log("Run the following command to push and trigger GitHub Actions release builds:");
    console.log("  git push origin HEAD --follow-tags");
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
