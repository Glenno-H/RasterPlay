import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { prepareSource } from "../tools/update-app.mjs";
import { latestRelease, publicRepository } from "../tools/update-release.mjs";

test("prepares an exact main commit beside existing installations and rejects unrelated commits", async t => {
  const run = promisify(execFile);
  const root = await mkdtemp(join(tmpdir(), "rp-update-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = join(root, "upstream"), releases = join(root, "releases");
  await mkdir(repository);
  await mkdir(releases);
  const git = async (...args) => (await run("git", [
    "-c", "user.name=RasterPlay fixture", "-c", "user.email=test@example.invalid", ...args,
  ], { cwd: repository })).stdout.trim();
  await git("init", "--initial-branch=main", "--template=");
  await writeFile(join(repository, "marker"), "first");
  await git("add", "marker");
  await git("commit", "-m", "Public source");
  const publicCommit = await git("rev-parse", "HEAD");
  await git("checkout", "-b", "unmerged");
  await writeFile(join(repository, "marker"), "unmerged");
  await git("commit", "-am", "Unmerged source");
  const unmerged = await git("rev-parse", "HEAD");
  await git("switch", "main");
  await writeFile(join(repository, "marker"), "second");
  await git("commit", "-am", "Later public revision");

  await writeFile(join(releases, "existing"), "previous installation");
  const fixture = { repository: pathToFileURL(repository).href, protocol: "file" };
  const checkout = await prepareSource(publicCommit, releases, fixture);
  assert.equal(await readFile(join(checkout, "marker"), "utf8"), "first");
  assert.equal(await readFile(join(checkout, ".git", "HEAD"), "utf8"), publicCommit + "\n");
  assert.equal(await readFile(join(releases, "existing"), "utf8"), "previous installation");
  const before = (await readdir(releases)).sort();
  await assert.rejects(prepareSource(unmerged, releases, fixture), /unavailable/);
  await assert.rejects(prepareSource("main", releases, fixture), /exact/);
  assert.deepEqual((await readdir(releases)).sort(), before);
});

test("queries the fixed public revision and derives a link instead of trusting returned URLs", async () => {
  const revision = "1".repeat(40);
  const result = await latestRelease(async (url, options) => {
    assert.equal(url, "https://api.github.com/repos/Glenno-H/RasterPlay/commits/main");
    assert.equal(options.redirect, "error");
    return { ok: true, json: async () => ({ sha: revision, html_url: "https://example.invalid/" }) };
  });
  assert.equal(result.revision, revision);
  assert.ok(result.url.startsWith(publicRepository + "/"));
  assert.ok(result.url.endsWith(revision));
  await assert.rejects(latestRelease(async () => ({ ok: true, json: async () => ({ sha: "main" }) })), /revision/);
  await assert.rejects(latestRelease(async () => ({ ok: false })), /failed/);
});
