const commitPattern = /^[a-f0-9]{40}$/;
export const publicRepository = "https://github.com/Glenno-H/RasterPlay";
export const isPublicRevision = value => typeof value === "string" && commitPattern.test(value);
export const appRelease = isPublicRevision(process.env.REPLAY_APP_VERSION) ? process.env.REPLAY_APP_VERSION : null;

export async function latestRelease(fetcher = fetch) {
  const response = await fetcher("https://api.github.com/repos/Glenno-H/RasterPlay/commits/main", {
    headers: { Accept: "application/vnd.github+json" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("GitHub source check failed.");
  const { sha } = await response.json();
  if (!isPublicRevision(sha)) throw Error("GitHub did not return a public revision.");
  return {
    revision: sha,
    url: appRelease && appRelease !== sha
      ? `${publicRepository}/compare/${appRelease}...${sha}`
      : `${publicRepository}/commit/${sha}`,
  };
}
