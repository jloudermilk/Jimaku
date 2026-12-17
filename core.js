/* AnimeVocab list builder: core logic. Runs in the browser and in Node (for tests). */
(function (root) {
  "use strict";

  const KANJI = /[\u4e00-\u9fff々]/;
  const KANA_ONLY = /^[\u3041-\u3096\u30A1-\u30FAー]+$/;
  const HIRA_END = /[\u3041-\u3096]$/;
  const ALL_KANJI = /^[\u4e00-\u9fff々]+$/;

  const DEFAULT_KNOWN = ("する いる ある なる やる くる くれる もらう あげる いく 行く 来る 見る みる おく しまう " +
    "こと もの ところ とき 時 ため よう はず わけ ほう 方 つもり まま うち 中 上 下 前 後 あと 間 " +
    "ない いい よい そう どう こう ああ もう まだ また とても ちょっと いう てる うる られる せる れる").split(" ");

  function k2h(s) {
    let o = "";
    for (const c of s || "") {
      const n = c.charCodeAt(0);
      o += n >= 0x30a1 && n <= 0x30f6 ? String.fromCharCode(n - 0x60) : c;
    }
    return o;
  }
  const hasKanji = (s) => KANJI.test(s);

  /* ---------- subtitles ---------- */

  function episodeFromName(name) {
    let m = /S\d+[ _.\-]?E(\d+)/i.exec(name) || /(?:episode|ep|e)[ _\-]?(\d+)/i.exec(name) || /(\d+)/.exec(name.replace(/\.[^.]+$/, ""));
    return m ? parseInt(m[1], 10) : null;
  }
  function seasonFromName(name) {
    const m = /S(\d+)[ _.\-]?E\d+/i.exec(name) || /season[ _\-]?(\d+)/i.exec(name);
    return m ? parseInt(m[1], 10) : null;
  }

  /* Returns the spoken lines of an .srt / .vtt file: no cue numbers, timings, speaker labels or sound cues. */
  function parseSubtitles(text) {
    text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const out = [];
    let prev = null;
    for (const block of text.split(/\n\s*\n/)) {
      const lines = block.split("\n").filter((l) => l.trim());
      const t = lines.findIndex((l) => l.includes("-->"));
      if (t < 0) continue;
      let body = lines.slice(t + 1).join(" ");
      body = body.replace(/<[^>]*>/g, "").replace(/\{[^}]*\}/g, "");
      body = body.replace(/（[^）]*）/g, " ").replace(/\([^)]*\)/g, "").replace(/［[^］]*］/g, " ").replace(/\[[^\]]*\]/g, " ");
      body = body.replace(/[♪～〜“”「」『』]/g, " ").replace(/\s+/g, " ").trim();
      if (!body || body === prev) continue;
      prev = body;
      out.push(body);
    }
    return out;
  }

  /* SDH subtitles sometimes print a reading straight after the kanji (褒美ほうび). Remove the repeat. */
  function stripFurigana(line, tokenizer) {
    const toks = tokenizer.tokenize(line);
    const surf = toks.map((t) => t.surface_form);
    const read = toks.map((t) => k2h(t.reading || ""));
    const res = [];
    for (let i = 0; i < toks.length; i++) {
      res.push(surf[i]);
      if (!hasKanji(surf[i])) continue;
      for (const span of [3, 2, 1]) {
        const s = i - span + 1;
        if (s < 0 || !surf.slice(s, i + 1).every(hasKanji)) continue;
        const r = read.slice(s, i + 1).join("");
        if (r.length < 2 || !surf.slice(i + 1).join("").startsWith(r)) continue;
        let acc = "", j = i + 1;
        while (j < toks.length && acc.length < r.length) acc += surf[j++];
        if (acc.length > r.length) res.push(acc.slice(r.length));
        i = j - 1;
        break;
      }
    }
    return res.join("");
  }

  /* ---------- dictionary ---------- */

  class Dict {
    constructor(tsv) {
      this.entries = [];
      this.index = new Map();
      const add = (form, i) => {
        const a = this.index.get(form);
        if (a) a.push(i); else this.index.set(form, [i]);
      };
      const lines = tsv.split("\n");
      for (const line of lines) {
        if (!line) continue;
        const f = line.split("\t");
        const e = { kanji: f[0] ? f[0].split("|") : [], kana: f[1].split("|"), gloss: f[2], pos: f[3] || "x", flags: f[4] || "" };
        const i = this.entries.push(e) - 1;
        for (const k of e.kanji) add(k, i);
        for (const k of e.kana) { add(k, i); const h = k2h(k); if (h !== k) add(h, i); }
      }
    }
    lookup(word, cls, surfRead) {
      const ids = this.index.get(word) || this.index.get(k2h(word));
      if (!ids) return null;
      const kanjiWord = hasKanji(word), hw = k2h(word);
      let best = null, bestScore = -1;
      for (const i of ids) {
        const e = this.entries[i];
        const common = e.flags.includes("c"), uk = e.flags.includes("u");
        const posOk = cls && e.pos.includes(cls);
        let score = (common ? 5 : 0) + (posOk ? 3 : 0), reading;
        if (kanjiWord) {
          if (!e.kanji.includes(word)) continue;
          let lcpBest = -1;
          for (const k of e.kana) {
            const h = k2h(k);
            let l = 0;
            while (surfRead && l < h.length && l < surfRead.length && h[l] === surfRead[l]) l++;
            if (l > lcpBest) { lcpBest = l; reading = h; }
          }
          score += Math.max(lcpBest, 0) * 2;
        } else {
          if (!e.kana.some((k) => k2h(k) === hw)) continue;
          if (!posOk || !(e.kanji.length === 0 || uk || common)) continue;
          score = (e.kanji.length === 0 || uk ? 4 : 0) + (common ? 6 : 0);
          reading = word;
        }
        if (score > bestScore) { bestScore = score; best = { reading, meaning: e.gloss }; }
      }
      return best;
    }
  }

  /* ---------- glossary (optional, user-maintained) ---------- */
  /* word<TAB>reading<TAB>meaning[<TAB>notes[<TAB>season|drop]]; a line with only a word and "drop" also works. */
  function parseGlossary(text) {
    const g = new Map();
    for (const raw of (text || "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line[0] === "#" || line[0] === "@" || line.startsWith("//")) continue;
      const f = raw.split("\t").map((x) => x.trim());
      const last = f[f.length - 1].toLowerCase();
      let flag = "";
      if (last === "season" || last === "drop") { flag = last; f.pop(); }
      if (!f[0] || g.has(f[0])) continue;
      g.set(f[0], { word: f[0], reading: f[1] || "", meaning: f[2] || "", notes: f[3] || "", flag });
    }
    return g;
  }

  /* ---------- main ---------- */

  function tokenClass(t) {
    const d = t.pos_detail_1;
    if (t.pos === "名詞") return ["固有名詞", "代名詞", "数", "非自立", "接尾", "特殊", "接続詞的", "動詞非自立的", "引用文字列"].includes(d) ? null : "n";
    if (t.pos === "動詞") return d === "自立" ? "v" : null;
    if (t.pos === "形容詞") return d === "自立" ? "a" : null;
    if (t.pos === "副詞") return "d";
    return null;
  }

  function analyseEpisode(lines, tokenizer) {
    const words = new Map();
    let i = 0;
    const clean = lines.map((l) => stripFurigana(l, tokenizer));
    for (const line of clean) {
      const toks = tokenizer.tokenize(line);
      for (let x = 0; x < toks.length; x++) {
        const t = toks[x];
        i++;
        const cls = tokenClass(t);
        if (!cls) continue;
        // "ふっ", "はっ" and similar gasps are read by the tokenizer as clipped verbs
        if (cls === "v" && /[っッ]$/.test(t.surface_form) && !(toks[x + 1] && /^[てたちとで]/.test(toks[x + 1].surface_form))) continue;
        const key = t.basic_form && t.basic_form !== "*" ? t.basic_form : t.surface_form;
        if (!/[\u3040-\u30ff\u4e00-\u9fff]/.test(key)) continue;
        let w = words.get(key);
        if (!w) words.set(key, (w = { n: 0, first: i, cls, read: k2h(t.reading || ""), known: t.word_type !== "UNKNOWN" }));
        w.n++;
      }
    }
    return { words, text: clean.join(" "), tokens: i };
  }

  function fileBase(show, season) { return `${show.trim().replace(/\s+/g, "_")}_S${season}_`; }

  function generate(input) {
    const { subtitles, tokenizer, dict } = input;
    const glossary = input.glossary || new Map();
    const o = Object.assign({ show: "Show", season: 1, minEpisodes: 4, includeOnce: true, known: DEFAULT_KNOWN }, input.options || {});
    const known = new Set(); for (const k of o.known) { known.add(k); known.add(k2h(k)); }
    const isKnown = (k) => known.has(k) || known.has(k2h(k));
    const warnings = [];

    // episodes
    const eps = new Map();
    for (const s of subtitles) {
      const n = s.episode != null ? s.episode : episodeFromName(s.name);
      if (n == null) { warnings.push(`No episode number found in "${s.name}"; file skipped.`); continue; }
      if (eps.has(n)) { warnings.push(`Episode ${n} was provided more than once; "${s.name}" skipped.`); continue; }
      eps.set(n, Object.assign({ name: s.name }, analyseEpisode(parseSubtitles(s.text), tokenizer)));
    }
    const epNums = [...eps.keys()].sort((a, b) => a - b);
    if (epNums.length) {
      for (let n = epNums[0]; n <= epNums[epNums.length - 1]; n++) if (!eps.has(n)) warnings.push(`Episode ${n} is missing: no subtitle file for it.`);
    }

    // season-wide counts
    const total = new Map(), inEps = new Map(), info = new Map();
    for (const n of epNums) for (const [k, w] of eps.get(n).words) {
      total.set(k, (total.get(k) || 0) + w.n);
      inEps.set(k, (inEps.get(k) || 0) + 1);
      if (!info.has(k)) info.set(k, w);
    }

    // resolve a word to its output fields once, so readings stay consistent across files
    const resolved = new Map(), skipped = new Map();
    function resolve(key) {
      if (resolved.has(key)) return resolved.get(key);
      let f = null;
      const g = glossary.get(key), w = info.get(key);
      if (g && g.flag === "drop") f = null;
      else if (g && g.meaning) {
        f = { word: key, reading: g.reading || (hasKanji(key) ? "" : key), meaning: g.meaning, notes: g.notes, source: "glossary" };
        if (!f.reading) { const d = dict.lookup(key, w && w.cls, w && w.read); f.reading = d ? d.reading : ""; }
      } else if (!isKnown(key) && w) {
        const d = dict.lookup(key, w.cls, w.read);
        if (d && !(key.length === 1 && !hasKanji(key))) f = { word: key, reading: hasKanji(key) ? d.reading : key, meaning: d.meaning, notes: "", source: "dictionary" };
        else if (!d) skipped.set(key, total.get(key) || 0);
      }
      if (f && (!f.reading || !KANA_ONLY.test(f.reading) || !f.meaning)) { skipped.set(key, total.get(key) || 0); f = null; }
      resolved.set(key, f);
      return f;
    }

    // phrases from the glossary that the tokenizer splits up are found by text search
    const phraseKeys = [...glossary.keys()].filter((k) => glossary.get(k).flag !== "drop" && hasKanji(k) && k.length >= 2 && (k.length >= 3 || ALL_KANJI.test(k)));
    // a word that only occurs inside a glossary phrase present in the text (鬼 in 鬼人族) is not a word of its own
    const isFragment = (k, text, phrases) => !glossary.has(k) && phrases.some((p) => p !== k && p.includes(k) && text.includes(p));
    const seasonText = epNums.map((n) => eps.get(n).text).join(" ");

    // season file
    const seasonSet = new Set(), seasonList = [];
    for (const [k, g] of glossary) if (g.flag === "season" && resolve(k)) { seasonSet.add(k); seasonList.push(resolve(k)); }
    const auto = [...inEps.keys()].filter((k) => !seasonSet.has(k) && inEps.get(k) >= o.minEpisodes && !(glossary.get(k) && glossary.get(k).flag === "drop") && !isFragment(k, seasonText, phraseKeys));
    auto.sort((a, b) => total.get(b) - total.get(a));
    const seasonAuto = [];
    for (const k of auto) { const f = resolve(k); if (f) { seasonSet.add(k); seasonAuto.push(f); } }

    const base = fileBase(o.show, o.season);
    const line = (f) => [f.word, f.reading, f.meaning].concat(f.notes ? [f.notes] : []).join("\t");
    const files = [];
    const sl = [`@title ${o.show} Season ${o.season} common words`];
    if (seasonList.length) sl.push("# Core words of the setting", ...seasonList.map(line));
    if (seasonAuto.length) sl.push(`# Words heard in ${o.minEpisodes} or more episodes, most frequent first`, ...seasonAuto.map(line));
    files.push({ name: `${base}season_common.txt`, text: sl.join("\n") + "\n", count: seasonList.length + seasonAuto.length });

    let autoCount = 0, glossCount = 0;
    for (const n of epNums) {
      const ep = eps.get(n), items = [], seen = new Set(), phrases = [];
      for (const k of phraseKeys) {
        const stem = k.length >= 4 && k.endsWith("する") ? k.slice(0, -2) : k.length >= 3 && /[るうくすつぬむぶぐい]$/.test(k) ? k.slice(0, -1) : k;
        let at = ep.text.indexOf(k), needle = k;
        // the stem only counts when the tokenizer did not already read it as a word of its own (務め is not 務める, 強い is not 強いる)
        if (at < 0 && stem !== k && !ep.words.has(stem)) { at = ep.text.indexOf(stem); needle = stem; }
        if (at < 0) continue;
        phrases.push(k);
        if (ep.words.has(k) || seasonSet.has(k)) continue;
        const f = resolve(k);
        if (!f) continue;
        const cnt = ep.text.split(needle).length - 1;
        seen.add(k);
        items.push({ n: cnt, first: (at / Math.max(ep.text.length, 1)) * ep.tokens, f });
      }
      for (const [k, w] of ep.words) {
        if (seasonSet.has(k) || seen.has(k)) continue;
        const inGloss = glossary.has(k);
        if (!inGloss) {
          if (isFragment(k, ep.text, phrases)) continue;                        // fragment of a listed phrase
          if (w.n < 2 && !o.includeOnce) continue;
          if ((total.get(k) || 0) < 2 && !(hasKanji(k) && k.length >= 2)) continue; // one-off kana scraps are mostly noise
        }
        const f = resolve(k);
        if (!f) continue;
        seen.add(k);
        items.push({ n: w.n, first: w.first, f });
      }
      items.sort((a, b) => (a.n >= 2 ? 0 : 1) - (b.n >= 2 ? 0 : 1) || a.first - b.first);
      const rep = items.filter((x) => x.n >= 2), once = items.filter((x) => x.n < 2);
      const out = [`@episode ${n}`];
      if (rep.length) out.push("# Words that come up more than once in this episode", ...rep.map((x) => line(x.f)));
      if (once.length) out.push("# Words that come up once", ...once.map((x) => line(x.f)));
      for (const x of items) x.f.source === "glossary" ? glossCount++ : autoCount++;
      files.push({ name: `${base}ep${String(n).padStart(2, "0")}.txt`, text: out.join("\n") + "\n", count: items.length });
    }

    const check = selfCheck(files, o.show, o.season, epNums);
    const skippedList = [...skipped.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).map(([w, c]) => ({ word: w, count: c }));
    return { files, check, warnings, skipped: skippedList, stats: { episodes: epNums, fromGlossary: glossCount, fromDictionary: autoCount, distinct: [...resolved.values()].filter(Boolean).length } };
  }

  /* The self-check from FORMAT.md section 1.5, run on the generated text. */
  function selfCheck(files, show, season, epNums) {
    const results = [];
    const esc = fileBase(show, season).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const nameRe = new RegExp("^" + esc + "(ep\\d\\d|season_common)\\.txt$");
    const badNames = files.filter((f) => !nameRe.test(f.name)).map((f) => f.name);
    const expect = (epNums ? epNums.length : files.length - 1) + 1;
    results.push({ check: "Files and names", pass: files.length === expect && !badNames.length, detail: `${files.length} files` + (badNames.length ? `; bad names: ${badNames.join(", ")}` : "") });
    const badFields = [], badRead = [], placeholders = [], dups = [], readings = new Map();
    for (const f of files) {
      const seen = new Set();
      for (const l of f.text.split("\n")) {
        if (!l || l[0] === "@" || l[0] === "#") continue;
        const p = l.split("\t");
        if (p.length < 3 || p.length > 4 || p.some((x) => !x.trim())) { badFields.push(`${f.name}: ${l}`); continue; }
        if (!KANA_ONLY.test(p[1])) badRead.push(`${f.name}: ${l}`);
        if (/…|\.\.\.|etc\.|TODO|\[|\]/.test(l)) placeholders.push(`${f.name}: ${l}`);
        const id = p[0] + "\t" + p[1];
        if (seen.has(id)) dups.push(`${f.name}: ${p[0]}`);
        seen.add(id);
        if (!readings.has(p[0])) readings.set(p[0], new Set());
        readings.get(p[0]).add(p[1]);
      }
    }
    const mism = [...readings.entries()].filter(([, s]) => s.size > 1).map(([w, s]) => `${w} (${[...s].join(" / ")})`);
    results.push({ check: "3 or 4 TAB-separated fields on every word line", pass: !badFields.length, detail: badFields.slice(0, 5).join(" | ") });
    results.push({ check: "Readings are kana only", pass: !badRead.length, detail: badRead.slice(0, 5).join(" | ") });
    results.push({ check: "No placeholder text", pass: !placeholders.length, detail: placeholders.slice(0, 5).join(" | ") });
    results.push({ check: "No duplicate word within a file", pass: !dups.length, detail: dups.slice(0, 5).join(" | ") });
    results.push({ check: "Same reading for a word in every file", pass: !mism.length, detail: mism.slice(0, 5).join(" | ") });
    results.push({ check: "Word counts", pass: true, detail: files.map((f) => `${f.name}: ${f.count}`).join(", ") });
    return results;
  }

  const api = { k2h, hasKanji, parseSubtitles, stripFurigana, episodeFromName, seasonFromName, Dict, parseGlossary, generate, selfCheck, DEFAULT_KNOWN, fileBase };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.AnimeVocab = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
