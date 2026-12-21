const { execFileSync } = require("node:child_process");
const { mkdirSync, mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { Script } = require("node:vm");

const projectRoot = resolve(__dirname, "..");
const codeFiles = ["Auth.gs", "Members.gs", "Drive.gs", "Code.gs"];
const manifestFile = "appsscript.json";
const usage = "Usage: node scripts/prepare-apps-script-release.cjs <deployed-commit> [release-commit]";

function git(...args) {
  return execFileSync("git", args, {cwd:projectRoot, encoding:"utf8", stdio:["ignore", "pipe", "pipe"]});
}

function resolveCommit(ref, label) {
  try {
    return git("rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
  } catch {
    throw new Error(`The ${label} revision must identify a commit in this repository.`);
  }
}

function readRuntime(commit) {
  const expectedPaths = [...codeFiles, manifestFile].map(file => `apps-script/${file}`);
  const unexpected = git("ls-tree", "-r", "--name-only", "-z", commit, "--", "apps-script/")
    .split("\0").filter(file => /\.(?:gs|js|html)$/i.test(file) && !expectedPaths.includes(file));
  if (unexpected.length) {
    throw new Error(`The Apps Script bundle does not account for ${unexpected.join(", ")} at ${commit}. Update the release helper to include these files.`);
  }

  const files = new Map();
  for (const file of [...codeFiles, manifestFile]) {
    try {
      files.set(file, git("show", `${commit}:apps-script/${file}`).replace(/\r\n/g, "\n"));
    } catch {
      throw new Error(`Could not read apps-script/${file} at ${commit}.`);
    }
  }
  return files;
}

function bundleRuntime(files, commit) {
  const source = codeFiles.map(file => `// ---- ${file} ----\n${files.get(file).trimEnd()}\n`).join("\n") + "\n";
  const manifest = files.get(manifestFile);
  try {
    new Script(source, {filename:`${commit}:Code.gs`});
    JSON.parse(manifest);
  } catch (error) {
    throw new Error(`Invalid Apps Script source or manifest at ${commit}: ${error.message}`);
  }
  return {source, manifest};
}

function writeBundle(directory, {source, manifest}) {
  writeFileSync(join(directory, "Code.gs"), source);
  writeFileSync(join(directory, manifestFile), manifest);
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return;
  }
  if (args.length < 1 || args.length > 2) throw new Error(usage);
  const [deployedRef, releaseRef = "HEAD"] = args;
  const deployedCommit = resolveCommit(deployedRef, "deployed");
  const releaseCommit = resolveCommit(releaseRef, "release");
  const deployed = readRuntime(deployedCommit);
  const release = readRuntime(releaseCommit);
  const changed = [...release.keys()].filter(file => deployed.get(file) !== release.get(file));

  console.log(`Deployed revision ${deployedCommit}\nRelease revision  ${releaseCommit}`);
  if (!changed.length) {
    console.log("The Apps Script runtime is unchanged. No Apps Script rollout is needed.");
    return;
  }

  const deployedBundle = bundleRuntime(deployed, deployedCommit);
  const releaseBundle = bundleRuntime(release, releaseCommit);
  const directory = mkdtempSync(join(tmpdir(), "lecoookboook-apps-script-"));
  const baseline = join(directory, "baseline");
  mkdirSync(baseline);
  writeBundle(directory, releaseBundle);
  writeBundle(baseline, deployedBundle);
  console.log(`Changed runtime files\n${changed.map(file => `  apps-script/${file}`).join("\n")}`);
  console.log(`Prepared the syntax-checked release in ${directory}`);
  console.log(`Prepared the deployed baseline in ${baseline}`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
