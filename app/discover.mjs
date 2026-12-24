import { profileKey } from "./preferences.mjs";
import { gameTitle } from "./artwork.mjs";

const key = item => item.system + ":" + item.id;
const titleOf = item => item.title || gameTitle(item) || item.name;
const el = (name, text, className) => {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (label, click) => {
  const node = el("button", label);
  node.type = "button";
  node.onclick = click;
  return node;
};

function profileState(name, fallback) {
  const storage = profileKey("discover." + name);
  let value = fallback;
  try { value = JSON.parse(localStorage.getItem(storage)) ?? fallback; } catch {}
  return {
    get value() { return value; },
    set(next) {
      value = next;
      try { localStorage.setItem(storage, JSON.stringify(next)); return true; }
      catch { return false; }
    },
  };
}

function duration(amount) {
  if (amount < 60) return Math.floor(amount) + " sec";
  const minutes = Math.floor(amount / 60);
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " h " + minutes % 60 + " min";
}

const facts = [
  ["system", "System"], ["year", "Release year"], ["genre", "Genre"], ["region", "Region"],
  ["developer", "Developer"], ["publisher", "Publisher"], ["players", "Players"],
  ["series", "Series"], ["release", "Edition"], ["format", "Format"], ["source", "Metadata source"],
];

export function setupDiscover({ play, systemName, photo, club, showArtwork = () => true }) {
  const reviews = profileState("reviews", {});
  const history = profileState("activity", {});
  const smart = profileState("smart", []);
  const votes = profileState("votes", {});
  const dialog = el("dialog");
  dialog.id = "discover-dialog";
  dialog.setAttribute("aria-labelledby", "discover-title");
  const caption = el("h2");
  caption.id = "discover-title";
  const close = button("×", () => dialog.close());
  close.setAttribute("aria-label", "Close discovery");
  close.autofocus = true;
  const header = el("header");
  header.append(caption, close);
  const body = el("div", undefined, "discover-content");
  dialog.append(header, body);
  document.body.append(dialog);

  let request;
  let session;
  let selected = [];
  let mode = "catalogue";
  let origin;
  let filters = {};
  let lastSurprise;
  let contextYear = "";
  const systemOptions = () => fetch("/api/systems").then(response => response.ok ? response.json() : [])
    .catch(() => []);

  function frame(title) {
    request?.abort();
    request = new AbortController();
    caption.textContent = title;
    body.replaceChildren();
    body.scrollTop = 0;
    if (!dialog.open) {
      origin = document.activeElement;
      dialog.showModal();
    } else close.focus({ preventScroll: true });
    return request.signal;
  }
  dialog.addEventListener("close", () => request?.abort());

  async function load(params, signal) {
    const response = await fetch("/api/discover?" + new URLSearchParams(params), { signal });
    const data = await response.json();
    if (!response.ok) throw Error(data.message || "Discovery is unavailable.");
    return data;
  }

  async function submitMetadata(data, signal) {
    const response = await fetch("/api/manage/discover", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: typeof data === "string" ? data : JSON.stringify(data), signal,
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.message);
    return result;
  }

  function fact(item, field) {
    if (field === "system") return systemName(item.system);
    if (field === "format") return item.set ? item.set.length + " disks" : item.format?.toUpperCase();
    return item[field];
  }

  function launch(item) {
    const btn = button(item.playable ? "Play" : "Indexed only");
    btn.disabled = !item.playable;
    if (item.playable) {
      btn.className = "discover-play";
      const trigger = document.createElement("button");
      btn.onclick = () => {
        dialog.close();
        play(trigger, item, origin?.isConnected ? origin : document.querySelector("#heading"));
        trigger.click();
      };
    }
    return btn;
  }

  function art(item, pins = true, showPhoto = true) {
    const row = el("div", undefined, "discover-game");
    if (photo && showPhoto) row.append(photo(item, "screen"));
    const copy = el("div", undefined, "discover-game-copy");
    const base = button(titleOf(item), () => details(item));
    base.className = "discover-title-button";
    const summary = [systemName(item.system), item.year, item.genre].filter(Boolean).join(" · ");
    copy.append(base, el("p", summary));
    row.append(copy);
    if (pins) row.append(launch(item));
    return row;
  }

  function mediaFigure(item, field, label) {
    const hash = item.art?.[field];
    if (!showArtwork() || !/^[a-f0-9]{64}$/.test(hash || "")) return;
    const figure = el("figure");
    const image = el("img");
    image.alt = label + " for " + titleOf(item);
    image.loading = "lazy";
    image.src = "/api/" + item.system + "/art/" + hash;
    image.onerror = () => figure.replaceWith(el("p", label + " unavailable."));
    figure.append(image, el("figcaption", label));
    return figure;
  }

  function comparison() {
    frame("Compare games");
    body.append(button("Discover", () => open()));
    if (!selected.length) return body.append(el("p", "Open a game’s details to add it to the comparison."));
    const rows = el("div", undefined, "discover-compare");
    for (const item of selected) {
      const column = el("article");
      column.append(art(item, false, false));
      if (showArtwork()) column.append(mediaFigure(item, "screen", "Screenshot") ??
        el("p", "No screenshot available.", "discover-no-screen"));
      column.append(launch(item), button("Remove " + titleOf(item), () => {
        selected = selected.filter(other => key(other) !== key(item));
        comparison();
      }), factList(item, true));
      if (item.description) column.append(el("p", item.description));
      rows.append(column);
    }
    body.append(rows);
  }

  function pin(item) {
    const isSelected = selected.some(other => key(other) === key(item));
    return button(isSelected ? "Remove from comparison" : "Add to comparison", event => {
      if (isSelected) selected = selected.filter(other => key(other) !== key(item));
      else selected = [...selected.slice(-2), item];
      const next = pin(item);
      event.currentTarget.replaceWith(next);
      next.focus();
    });
  }

  function factList(item, all = false) {
    const dl = el("dl", undefined, "discover-facts");
    for (const [field, label] of facts) {
      const value = fact(item, field);
      if (value || all) dl.append(el("dt", label), el("dd", value || "—"));
    }
    return dl;
  }

  function localSection(item) {
    const ref = key(item);
    const prior = reviews.value[ref] || {};
    const activity = history.value[ref];
    const section = el("section");
    const form = el("form", undefined, "discover-review");
    const rating = el("select");
    rating.append(new Option("Unrated", ""));
    for (const i of [1, 2, 3, 4, 5]) rating.append(new Option(i + " / 5", i));
    rating.value = prior.rating || "";
    const ratingLabel = el("label", "Your rating");
    ratingLabel.append(rating);
    const review = el("textarea");
    review.maxLength = 3000;
    review.rows = 3;
    review.value = prior.text || "";
    const reviewLabel = el("label", "Your review");
    reviewLabel.append(review);
    const save = el("button", "Save review");
    const status = el("p", undefined, "discover-feedback");
    status.setAttribute("role", "status");
    form.append(ratingLabel, reviewLabel, save, status);
    form.onsubmit = event => {
      event.preventDefault();
      const value = { ...reviews.value };
      if (rating.value || review.value.trim())
        value[ref] = { rating: Number(rating.value), text: review.value.trim() };
      else delete value[ref];
      status.textContent = reviews.set(value) ? "Saved to this player profile." : "Browser storage is unavailable.";
    };
    section.append(el("h3", "Your play history"));
    if (activity) {
      const when = new Date(activity.last).toLocaleDateString();
      section.append(el("p", activity.plays + (activity.plays === 1 ? " session" : " sessions") +
        " · " + duration(activity.seconds) + " in player · Last played " + when));
    } else section.append(el("p", "No timed sessions recorded."));
    section.append(form);
    return section;
  }

  function downloadSection(item, signal) {
    const panel = el("details", undefined, "discover-lookup");
    panel.append(el("summary", "Look up metadata on Wikidata"));
    const form = el("form", undefined, "discover-actions");
    const search = el("input");
    search.value = titleOf(item).slice(0, 160);
    search.maxLength = 160;
    search.required = true;
    const label = el("label", "Search title");
    label.append(search);
    const submit = el("button", "Search Wikidata");
    form.append(label, submit);
    const status = el("p", undefined, "discover-feedback");
    status.setAttribute("role", "status");
    const matches = el("div", undefined, "discover-results");
    panel.append(el("p", "Search sends the title above to Wikidata. An administrator can review and save a matching entry."),
      form, status, matches);
    form.onsubmit = async event => {
      event.preventDefault();
      matches.replaceChildren();
      submit.disabled = true;
      status.textContent = "Searching Wikidata…";
      try {
        const { candidates } = await submitMetadata({ lookup: search.value.trim() }, signal);
        if (signal.aborted) return;
        status.textContent = candidates.length ? "Check the title and year before saving." : "No matching games found.";
        for (const candidate of candidates) {
          const row = el("article", undefined, "discover-version");
          const source = el("a", "View on Wikidata");
          source.href = candidate.source;
          source.target = "_blank";
          source.rel = "noopener noreferrer";
          const save = button("Use this match", async () => {
            save.disabled = true;
            try {
              const metadata = Object.fromEntries(facts.map(([name]) => [name, item[name]])
                .filter(([name, value]) => value && ["year", "genre", "publisher", "developer", "players",
                  "series", "region"].includes(name)));
              if (item.description) metadata.description = item.description;
              for (const [name, value] of Object.entries(candidate)) if (value) metadata[name] = value;
              await submitMetadata({ version: 1, games: { [key(item)]: metadata } }, signal);
              if (!signal.aborted) details(item);
            } catch (error) {
              if (!signal.aborted) status.textContent = error.message;
            } finally { save.disabled = false; }
          });
          const description = [candidate.description, candidate.year].filter(Boolean).join(" · ");
          const actions = el("div", undefined, "discover-actions");
          actions.append(save, source);
          row.append(el("strong", candidate.title), el("p", description), actions);
          matches.append(row);
        }
      } catch (error) {
        if (!signal.aborted) status.textContent = error.message;
      } finally { submit.disabled = false; }
    };
    return panel;
  }

  async function details(item) {
    const signal = frame(titleOf(item));
    body.append(el("p", "Loading game details…"));
    try {
      const data = await load({ action: "details", system: item.system, id: item.id }, signal);
      if (signal.aborted) return;
      body.replaceChildren();
      const current = data.item;
      caption.textContent = titleOf(current);
      const buttons = el("div", undefined, "discover-actions");
      buttons.append(button("Discover", () => open()), launch(current), pin(current), button("Compare", comparison));
      if (club) buttons.append(button("Game tools", () => { dialog.close(); club(current); }));
      const download = el("a", "Download this game’s metadata");
      download.href = "/api/discover?" + new URLSearchParams({ action: "download", system: current.system, id: current.id });
      download.download = "game-metadata.json";
      const artwork = el("a", "Change artwork");
      artwork.href = "/settings#art/" + current.system + "/" + current.id;
      buttons.append(artwork, download);
      body.append(buttons);
      const hero = el("div", undefined, "discover-hero");
      if (photo) hero.append(photo(current, "cover"));
      const copy = el("div");
      if (current.description) copy.append(el("p", current.description, "discover-description"));
      copy.append(factList(current), el("p", current.name));
      hero.append(copy);
      body.append(hero, downloadSection(current, signal));
      const media = el("div", undefined, "discover-media");
      for (const [field, label] of [["cover", "Cover"], ["screen", "Screenshot"], ["title", "Title screen"], ["logo", "Logo"]]) {
        const figure = mediaFigure(current, field, label);
        if (figure) media.append(figure);
      }
      if (media.childElementCount) body.append(el("h3", "Artwork and screenshots"), media);
      document.dispatchEvent(new CustomEvent("gameextras", { detail: { item: current, body } }));
      if (data.versionTotal > 1) {
        const section = el("section");
        const group = key(current);
        const heading = el("h3", "Versions (" + data.versionTotal + ")");
        const list = el("div", undefined, "discover-results");
        const visible = data.versions;
        const preferred = visible.find(version => votes.value[key(version)] &&
          visible.every(other => (votes.value[key(other)] || 0) <= votes.value[key(version)]));
        for (const version of visible) {
          const row = el("article", undefined, "discover-version");
          const controls = el("div", undefined, "discover-actions");
          const vote = el("select");
          vote.setAttribute("aria-label", "Vote for " + version.name);
          vote.append(new Option("Rate this version", ""));
          for (const i of [1, 2, 3, 4, 5]) vote.append(new Option(i + " / 5", i));
          vote.value = votes.value[key(version)] || "";
          vote.onchange = () => {
            const value = { ...votes.value };
            if (vote.value) value[key(version)] = Number(vote.value);
            else delete value[key(version)];
            const saved = votes.set(value);
            feedback.textContent = saved ? "Vote saved to this player profile." : "Browser storage is unavailable.";
            const highest = visible.reduce((best, item) =>
              (value[key(item)] || 0) > (value[key(best)] || 0) ? item : best);
            winner.textContent = value[key(highest)] ? "Your highest-rated version is " + highest.name + "." : "";
          };
          controls.append(vote, pin(version));
          row.append(art(version), el("p", version.name), controls);
          if (key(version) === group) row.classList.add("discover-current");
          list.append(row);
        }
        const winner = el("p", preferred ? "Your highest-rated version is " + preferred.name + "." : "");
        const feedback = el("p", undefined, "discover-feedback");
        feedback.setAttribute("role", "status");
        section.replaceChildren(heading, winner, feedback, list);
        if (visible.length < data.versionTotal)
          section.append(el("p", "Showing the first " + visible.length + " versions."));
        body.append(section);
      }
      body.append(localSection(current));
      if (data.related.length) body.append(el("h3", "Related games"), results(data.related));
    } catch (error) {
      if (!signal.aborted) body.replaceChildren(el("p", error.message), button("Discover", () => open()));
    }
  }

  function results(items) {
    const list = el("div", undefined, "discover-results");
    list.append(...items.map(item => art(item)));
    return list;
  }

  function management() {
    const signal = frame("Game metadata");
    const text = el("p", "Import a RasterPlay metadata JSON file to add descriptions and release information. Download a game’s metadata from Details to use as a template.");
    const download = el("a", "Download imported metadata");
    download.href = "/api/discover?action=download";
    download.download = "rasterplay-metadata.json";
    const file = el("input");
    file.type = "file";
    file.accept = ".json,application/json";
    const label = el("label", "Metadata file ");
    label.append(file);
    const status = el("p", "", "discover-feedback");
    status.setAttribute("role", "status");
    const submit = button("Import metadata", async () => {
      const source = file.files[0];
      if (!source || source.size > 4 * 1024 * 1024) {
        status.textContent = "Choose a JSON file up to 4 MiB.";
        return;
      }
      submit.disabled = true;
      try {
        const result = await submitMetadata(await source.text(), signal);
        status.textContent = "Imported metadata for " + result.updated + (result.updated === 1 ? " game." : " games.");
      } catch (error) { status.textContent = error.message; }
      finally { submit.disabled = false; }
    });
    body.append(button("Discover", () => open()), text, download, el("p", "Import requires library administrator access."),
      label, submit, status);
  }

  function field(label, all, options, value, update) {
    const node = el("label", label);
    const select = el("select");
    select.setAttribute("aria-label", label);
    select.append(new Option(all, ""), ...options.map(([name, id]) => new Option(name, id)));
    if (value && !options.some(([, id]) => id === value)) select.append(new Option(value, value));
    select.value = value || "";
    select.onchange = () => update(select.value);
    node.append(select);
    return node;
  }

  function playedReferences(systems) {
    const refs = Object.entries(history.value)
      .sort(([, a], [, b]) => b.last - a.last)
      .map(([ref]) => ref);
    for (const system of systems) {
      try {
        const recent = JSON.parse(localStorage.getItem(profileKey(system + ".recent")));
        if (!Array.isArray(recent)) continue;
        refs.push(...recent.filter(id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id))
          .map(id => system + ":" + id));
      } catch {}
    }
    return [...new Set(refs)];
  }

  function hardware(entries, systems) {
    const section = el("section", undefined, "discover-hardware");
    for (const [year, releases] of Map.groupBy(entries, entry => entry.year)) {
      const group = el("div", undefined, "discover-hardware-year");
      group.append(el("h3", year));
      const list = el("ul");
      for (const { name, system, region } of releases) {
        const row = el("li");
        const text = region ? name + " · " + region : name;
        if (systems.includes(system)) row.append(button(text, () => {
          filters = { system };
          contextYear = "";
          open("catalogue");
        }));
        else row.textContent = text;
        list.append(row);
      }
      group.append(list);
      section.append(group);
    }
    body.append(section);
  }

  async function open(next = mode, chooseSurprise = false, offset = 0) {
    mode = next;
    const selectedFilters = { ...filters };
    const action = next === "surprise" ? (chooseSurprise ? "surprise" : "catalogue") : next;
    const signal = frame("Discover");
    const navigation = el("nav", undefined, "discover-actions");
    navigation.setAttribute("aria-label", "Discovery views");
    for (const [name, label] of [["catalogue", "Smart collections"], ["surprise", "Surprise me"], ["timeline", "Museum timeline"]]) {
      const control = button(label, () => open(name));
      control.setAttribute("aria-pressed", name === mode || (mode === "hardware" && name === "timeline"));
      navigation.append(control);
    }
    navigation.append(button("Compare" + (selected.length ? " (" + selected.length + ")" : ""), comparison),
      button("Metadata", management));
    const loading = el("p", "Loading discovery…", "discover-feedback");
    loading.setAttribute("role", "status");
    body.append(navigation, loading);
    if (mode === "hardware" || mode === "timeline") {
      const timelineNav = el("nav", undefined, "discover-actions");
      timelineNav.setAttribute("aria-label", "Museum views");
      for (const [view, label] of [["timeline", "Game releases"], ["hardware", "Hardware releases"]]) {
        const control = button(label, () => open(view));
        control.setAttribute("aria-pressed", mode === view);
        timelineNav.append(control);
      }
      loading.before(timelineNav);
    }
    try {
      const systems = await systemOptions();
      if (signal.aborted) return;
      if (mode === "hardware") {
        const data = await load({ action }, signal);
        if (signal.aborted) return;
        loading.remove();
        hardware(data.entries, systems);
        return;
      }
      const { system, genre, region, decade, theme, players } = selectedFilters;
      const params = { action, offset, system: system || "all", genre: genre || "", region: region || "",
        decade: decade || "", players: players || "", year: mode === "timeline" ? contextYear : "" };
      if (["unplayed", "gems", "new"].includes(theme)) {
        const refs = playedReferences(systems);
        if (theme === "new") params.omitSystems = [...new Set(refs.map(ref => ref.split(":")[0]))].join(",");
        else params.exclude = refs.slice(0, 150).join(",");
      }
      if (theme === "gems") params.gems = "1";
      if (theme === "late retro") params.after = "1995";
      const surpriseParams = chooseSurprise && lastSurprise
        ? { ...params, exclude: [params.exclude, key(lastSurprise)].filter(Boolean).join(",") } : params;
      const data = await load(surpriseParams, signal);
      if (signal.aborted) return;
      if (chooseSurprise && !data.item && surpriseParams !== params) {
        const retry = await load(params, signal);
        if (signal.aborted) return;
        data.item = retry.item;
      }
      loading.remove();
      const filterFields = el("div", undefined, "discover-filters");
      const update = (key, value) => {
        filters[key] = value;
        if (key === "system") filters = { ...filters, genre: "", region: "" };
        if (key === "decade" || key === "system") contextYear = "";
        lastSurprise = undefined;
        open(mode);
      };
      const pairs = list => list.map(value => [value, value]);
      filterFields.append(
        field("System", "All systems", systems.map(id => [systemName(id), id]), system, value => update("system", value)),
        field("Genre", "All genres", pairs(data.facets.genres), genre, value => update("genre", value)),
        field("Region", "All regions", pairs(data.facets.regions), region, value => update("region", value)),
        field("Decade", "All decades", data.facets.decades.map(value => [value + "s", value]), decade, value => update("decade", value)),
        field("Players", "Any player count", [["Solo only", "solo"], ["2+ players", "2"], ["4+ players", "4"]],
          players, value => update("players", value)),
        field("Theme", "Any game", [["Unplayed games", "unplayed"], ["Try a new system", "new"],
          ["Childhood favourites", "childhood"], ["Hidden gems", "gems"], ["Released in 1995 or later", "late retro"]],
          theme, value => update("theme", value)),
      );
      filterFields.append(button("Clear filters", () => {
        filters = {};
        contextYear = "";
        lastSurprise = undefined;
        open(mode);
      }));
      body.append(filterFields);
      if (theme === "childhood" && !decade) {
        body.append(el("p", "Choose the decade you want to revisit."));
        return;
      }
      if (mode === "catalogue") {
        const manager = el("div", undefined, "discover-actions");
        const name = el("input");
        name.placeholder = "Collection name";
        name.setAttribute("aria-label", "Smart collection name");
        name.maxLength = 60;
        const store = button("Save smart collection", () => {
          const label = name.value.trim();
          if (!label) { name.focus(); return; }
          smart.set([...smart.value.filter(saved => saved.label !== label), { label, filters: selectedFilters }].slice(-30));
          open(mode);
        });
        const collection = field("Saved collections", "Choose a collection",
          pairs(smart.value.map(saved => saved.label)), "", label => {
            const saved = smart.value.find(entry => entry.label === label);
            if (!saved) return;
            filters = { ...saved.filters };
            contextYear = "";
            open(mode);
          });
        const list = el("ul", undefined, "discover-saved");
        for (const saved of smart.value) {
          const row = el("li");
          row.append(button("Delete " + saved.label, () => {
            smart.set(smart.value.filter(entry => entry.label !== saved.label));
            open(mode);
          }));
          list.append(row);
        }
        const manage = el("details");
        manage.append(el("summary", "Manage smart collections"), list);
        manager.append(collection, name, store);
        if (smart.value.length) manager.append(manage);
        body.append(manager);
      }
      if (mode === "surprise") {
        body.append(button("Pick a game", () => open("surprise", true)));
        if (chooseSurprise) {
          if (data.item) {
            lastSurprise = data.item;
            body.append(art(data.item));
          } else body.append(el("p", "No games match these filters."));
        }
        return;
      }
      if (mode === "timeline") {
        const years = (data.years || []).map(({ year, count }) => [year + " (" + count + ")", year]);
        body.append(field("Release year", "All dated releases", years, contextYear, year => {
          contextYear = year;
          open(mode);
        }));
      }
      body.append(el("p", data.total ? (offset + 1) + "–" + (offset + data.items.length) + " of " + data.total + " games"
        : "No games match these filters."));
      if (mode === "timeline") {
        const years = Map.groupBy(data.items, item => item.year);
        for (const [year, items] of years) {
          const section = el("section", undefined, "discover-year");
          section.append(el("h3", year), results(items));
          body.append(section);
        }
      } else body.append(results(data.items));
      const paging = el("div", undefined, "discover-actions");
      if (offset) paging.append(button("Previous", () => open(mode, false, Math.max(0, offset - 30))));
      if (offset + data.items.length < data.total) paging.append(button("Next", () => open(mode, false, offset + 30)));
      body.append(paging);
    } catch (error) {
      if (!signal.aborted) loading.textContent = error.message;
    }
  }

  function checkpoint(playIncrement = 0) {
    if (!session) return;
    const now = Date.now();
    const previous = history.value[session.ref] || { plays: 0, seconds: 0 };
    const next = { ...history.value, [session.ref]: {
      plays: previous.plays + playIncrement,
      seconds: previous.seconds + Math.max(0, (now - session.at) / 1000),
      last: session.started,
    } };
    session.at = now;
    const all = Object.entries(next);
    history.set(Object.fromEntries(all.length <= 200 ? all :
      all.sort(([, a], [, b]) => b.last - a.last).slice(0, 200)));
  }
  function ended() {
    checkpoint();
    session = undefined;
  }
  function started(item) {
    if (!item || item.local || !item.id || !item.system) return;
    ended();
    const now = Date.now();
    session = { ref: key(item), started: now, at: now };
    checkpoint(1);
  }
  window.addEventListener("pagehide", ended);
  return { open: () => open(), details, started, ended, activity: () => history.value };
}
