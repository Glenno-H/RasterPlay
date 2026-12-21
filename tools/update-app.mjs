import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { isPublicRevision, publicRepository } from "./update-release.mjs";

const run = promisify(execFile);

export async function prepareSource(revision, releasesDirectory, { repository, protocol } = {
  repository: publicRepository + ".git", protocol: "https",
}) {
  if (!isPublicRevision(revision)) throw Error("Choose an exact, lowercase 40-character GitHub commit SHA.");
  const parent = await realpath(releasesDirectory);
  const checkout = await mkdtemp(join(parent, "RasterPlay-" + revision.slice(0, 12) + "-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  Object.assign(env, {
    GIT_ALLOW_PROTOCOL: protocol,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  });
  const git = (...args) => run("git", [
    "-c", "core.hooksPath=/dev/null",
    "-c", "http.followRedirects=false",
    "-c", "submodule.recurse=false",
    ...args,
  ], { cwd: checkout, env, timeout: 5 * 60_000 });
  try {
    await git("init", "--quiet", "--template=");
    await git("fetch", "--quiet", "--no-tags", repository, "refs/heads/main:refs/remotes/origin/main");
    try {
      const { stdout } = await git("cat-file", "-t", revision);
      if (stdout.trim() !== "commit") throw Error();
      await git("merge-base", "--is-ancestor", revision, "refs/remotes/origin/main");
    } catch {
      throw Error("That commit is unavailable on public RasterPlay main.");
    }
    await git("checkout", "--quiet", "--detach", revision);
    return checkout;
  } catch (error) {
    await rm(checkout, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [revision, parent, ...rest] = process.argv.slice(2);
    if (!revision || !parent || rest.length) {
      throw Error("Usage: node tools/update-app.mjs <commit-sha> <existing-releases-directory>");
    }
    if (process.getuid?.() === 0) throw Error("Run the source updater as a regular host user.");
    console.log(await prepareSource(revision, parent));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
