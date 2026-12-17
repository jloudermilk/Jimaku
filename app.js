/* AnimeVocab list builder: page glue. */
(function () {
  "use strict";
  const AV = window.AnimeVocab;
  const $ = (id) => document.getElementById(id);
  const state = { subs: [], tokenizer: null, dict: null, result: null };

  $("known").value = AV.DEFAULT_KNOWN.join(" ");

  function setStatus(t) { $("status").textContent = t; }

  function renderFiles() {
    const ul = $("fileList");
    ul.textContent = "";
    state.subs.sort((a, b) => (a.episode ?? 1e9) - (b.episode ?? 1e9));
    for (const s of state.subs) {
      const li = document.createElement("li");
      const a = document.createElement("span"); a.textContent = s.name;
      const b = document.createElement("span"); b.textContent = s.episode == null ? "no episode number" : "episode " + s.episode;
      li.append(a, b); ul.append(li);
    }
    $("go").disabled = !state.subs.length;
  }

  async function addFiles(fileList) {
    const rejected = [];
    for (const f of fileList) {
      const text = await f.text();
      if (!text.includes("-->")) { rejected.push(f.name); continue; }
      if (state.subs.some((s) => s.name === f.name)) continue;
      state.subs.push({ name: f.name, text, episode: AV.episodeFromName(f.name) });
      const s = AV.seasonFromName(f.name);
      if (s && !state.seasonTyped) $("season").value = s;
    }
    renderFiles();
    setStatus(rejected.length ? `Not a subtitle file (no cue timings), left out: ${rejected.join(", ")}` : "");
  }
  $("season").addEventListener("input", () => { state.seasonTyped = true; });

  const drop = $("drop");
  drop.addEventListener("click", () => $("subs").click());
  drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("subs").click(); } });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); addFiles(e.dataTransfer.files); });
  $("subs").addEventListener("change", (e) => addFiles(e.target.files));

  function loadTokenizer() {
    if (state.tokenizer) return Promise.resolve(state.tokenizer);
    return new Promise((resolve, reject) => {
      kuromoji.builder({ dicPath: "dict/" }).build((err, t) => (err ? reject(err) : resolve((state.tokenizer = t))));
    });
  }
  async function loadDict() {
    if (state.dict) return state.dict;
    const r = await fetch("data/jmdict.tsv");
    if (!r.ok) throw new Error("Could not load the dictionary file (data/jmdict.tsv).");
    return (state.dict = new AV.Dict(await r.text()));
  }

  function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const textBlob = (t) => new Blob([t], { type: "text/plain;charset=utf-8" });

  function render(r, show, season) {
    $("results").hidden = false;
    const w = $("warnings"); w.textContent = "";
    for (const m of r.warnings) { const p = document.createElement("p"); p.className = "warn"; p.textContent = m; w.append(p); }
    $("summary").textContent = `${r.files.length} files, ${r.stats.distinct} distinct words. ` +
      `${r.stats.fromGlossary} entries came from your glossary and ${r.stats.fromDictionary} from the dictionary.`;
    const tb = $("files"); tb.textContent = "";
    for (const f of r.files) {
      const tr = document.createElement("tr");
      const n = document.createElement("td"); n.textContent = f.name;
      const c = document.createElement("td"); c.className = "num"; c.textContent = f.count;
      const d = document.createElement("td");
      const b1 = document.createElement("a"); b1.href = "#"; b1.textContent = "download";
      b1.addEventListener("click", (e) => { e.preventDefault(); download(f.name, textBlob(f.text)); });
      const b2 = document.createElement("a"); b2.href = "#"; b2.textContent = "preview"; b2.style.marginLeft = "12px";
      b2.addEventListener("click", (e) => { e.preventDefault(); $("previewName").textContent = f.name; $("preview").textContent = f.text; $("preview").closest("details").open = true; });
      d.append(b1, b2); tr.append(n, c, d); tb.append(tr);
    }
    const cb = $("check"); cb.textContent = "";
    for (const c of r.check) {
      const tr = document.createElement("tr");
      const a = document.createElement("td"); a.textContent = c.pass ? "pass" : "FAIL"; a.className = c.pass ? "pass" : "fail";
      const b = document.createElement("td"); b.textContent = c.check;
      const d = document.createElement("td"); d.textContent = c.detail; d.className = "hint";
      tr.append(a, b, d); cb.append(tr);
    }
    $("skipped").textContent = r.skipped.map((x) => `${x.word} (${x.count})`).join("、 ") || "Nothing skipped.";
    $("previewName").textContent = r.files[0].name; $("preview").textContent = r.files[0].text;
    state.zipName = `${AV.fileBase(show, season)}animevocab.zip`;
  }

  $("go").addEventListener("click", async () => {
    const show = $("show").value.trim();
    if (!show) { setStatus("Type the show name first."); $("show").focus(); return; }
    $("go").disabled = true;
    try {
      setStatus("Loading the tokenizer and dictionary (about 20 MB the first time)…");
      const [tokenizer, dict] = await Promise.all([loadTokenizer(), loadDict()]);
      setStatus("Reading the subtitles…");
      await new Promise((r) => setTimeout(r, 30));
      const gf = $("gloss").files[0];
      const glossary = gf ? AV.parseGlossary(await gf.text()) : new Map();
      const season = parseInt($("season").value, 10) || 1;
      const r = AV.generate({
        subtitles: state.subs, tokenizer, dict, glossary,
        options: { show, season, minEpisodes: parseInt($("minEps").value, 10) || 4, includeOnce: $("once").checked, known: $("known").value.split(/\s+/).filter(Boolean) },
      });
      state.result = r;
      render(r, show, season);
      setStatus(r.check.every((c) => c.pass) ? "Done. Self-check passed." : "Done, but the self-check found problems.");
    } catch (e) {
      console.error(e);
      setStatus("Something went wrong: " + e.message);
    }
    $("go").disabled = false;
  });

  $("zip").addEventListener("click", async () => {
    if (!state.result) return;
    const z = new JSZip();
    for (const f of state.result.files) z.file(f.name, f.text);
    download(state.zipName, await z.generateAsync({ type: "blob", compression: "DEFLATE" }));
  });

  window.__avState = state; // handy when debugging from the console
})();
