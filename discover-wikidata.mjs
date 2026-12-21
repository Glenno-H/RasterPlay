import { problem } from "./library-access.mjs";

const entityId = /^Q[1-9]\d{0,11}$/;
const endpoint = "https://www.wikidata.org/w/api.php";

async function query(params, fetcher) {
  const response = await fetcher(endpoint + "?" + new URLSearchParams({ format: "json", ...params }), {
    headers: { "Api-User-Agent": "RasterPlay/1.0 (interactive game metadata lookup)" },
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Wikidata request failed");
  const parts = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > 1024 * 1024) throw Error("Wikidata returned too much data");
    parts.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(parts));
  if (data.error) throw Error("Wikidata request failed");
  return data;
}

export async function wikidataLookup(title, fetcher = fetch) {
  try {
    const result = await query({ action: "wbsearchentities", search: title, type: "item",
      language: "en", uselang: "en", limit: "8" }, fetcher);
    const ids = (result.search || []).map(item => item.id).filter(id => entityId.test(id)).slice(0, 8);
    if (!ids.length) return [];
    const { entities } = await query({ action: "wbgetentities", ids: ids.join("|"),
      props: "labels|descriptions|claims", languages: "en" }, fetcher);
    return ids.flatMap(id => {
      const entity = entities?.[id];
      const name = entity?.labels?.en?.value;
      const description = entity?.descriptions?.en?.value;
      const isGame = entity?.claims?.P31?.some(statement =>
        statement.rank !== "deprecated" && statement.mainsnak?.datavalue?.value?.id === "Q7889");
      if (!isGame || typeof name !== "string") return [];
      const years = (entity.claims.P577 || []).flatMap(statement => {
        const date = statement.mainsnak?.datavalue?.value;
        const year = date?.time?.match(/^\+((?:19|20)\d\d)-/)?.[1];
        return statement.rank !== "deprecated" && year && date.precision >= 9 ? [year] : [];
      }).sort();
      return [{
        title: name.slice(0, 160), description: typeof description === "string" ? description.slice(0, 4000) : "",
        year: years[0] || "", source: "https://www.wikidata.org/wiki/" + id,
      }];
    });
  } catch {
    throw problem(502, "Wikidata is unavailable. Try again later.");
  }
}
