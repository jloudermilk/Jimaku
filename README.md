# Jimaku

Jimaku (字幕, "subtitles") is a static web page that turns Japanese subtitle files (.srt or .vtt, one per episode) into
AnimeVocab word lists in the layout described in `FORMAT.md`:

    <Show>_S<season>_season_common.txt
    <Show>_S<season>_ep01.txt, _ep02.txt, ...

Everything runs in the browser. No subtitle file is uploaded anywhere.

## Put it on GitHub Pages

1. Create a repository and commit every file in this folder to its root (keep the folder layout).
2. In the repository: Settings > Pages > Build and deployment > Source "Deploy from a branch",
   branch `main`, folder `/ (root)`.
3. Open `https://<your-user>.github.io/<repository>/`.

The empty `.nojekyll` file tells Pages to serve the files as they are. To try it on your own
computer, run `python -m http.server` (`python3` on macOS and Linux) in this folder and open http://localhost:8000
(opening `index.html` directly from disk does not work, because the page fetches its data files).

## How the lists are built

- Speaker labels, sound cues, repeated cues and inline furigana are stripped from the subtitles.
- Each line is split into words with kuromoji.js; nouns, verbs, adjectives and adverbs are counted
  per episode in dictionary form. Names, pronouns, numbers and particles are left out.
- **Season file:** words heard in at least N episodes (default 4), most frequent first.
- **Episode files:** every other word of that episode: the ones said more than once first,
  then the ones said once, each group in order of appearance.
- Readings and meanings come from JMdict (first sense). They are not checked against the scene.
- The self-check from FORMAT.md section 1.5 runs on the output and is shown on the page.

## Glossary files

A glossary is a TAB-separated text file with your own entries. It overrides the dictionary:

    word<TAB>reading<TAB>meaning[<TAB>notes][<TAB>season|drop]

- `season` forces the word into the season file; `drop` removes it everywhere (`word<TAB>drop`).
- Phrases the tokenizer would split (手に負えない, 魂鑑定) are found by text search when they
  are in the glossary.
- A generated list that you have corrected can be loaded back as a glossary.
- `glossaries/` holds a ready-made glossary for 領民0人スタートの辺境領主様 season 1.

## Limits

- Meanings are the first dictionary sense, so words with several senses can be wrong for the scene.
- Words missing from the dictionary (invented terms, slang) are skipped and listed under "Skipped".
- Episode titles are not known, so no `@title` line is written in episode files.

## Third-party data and code

- JMdict, Electronic Dictionary Research and Development Group, CC BY-SA 4.0 (`data/jmdict.tsv` is derived from it).
- kuromoji.js, Apache License 2.0, with the IPADIC dictionary (`vendor/kuromoji.js`, `dict/`).
- JSZip, MIT licence (`vendor/jszip.min.js`).
