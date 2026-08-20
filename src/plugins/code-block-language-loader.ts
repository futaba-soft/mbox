import { LanguageDescription, type Language } from "@codemirror/language";
import { languages as codeMirrorLanguages } from "@codemirror/language-data";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { parseCodeBlockKitFileName, parseCodeBlockKitInfoString } from "./code-block-kit.js";

// Dynamically loads a code block's highlight language from CodeMirror's full
// @codemirror/language-data registry (~140 languages, each fetched via a
// dynamic import only when actually used), rather than the small hardcoded
// JS/TS list in code-block-kit.ts. Kept in its own file so code-block-kit
// itself stays loader-free -- but every notation's highlight plugin imports
// this module statically, so the registry's METADATA ships to every consumer
// regardless of options. What the synchronous default actually buys is not a
// smaller bundle: it is that no registry lookup runs and no language is ever
// fetched at runtime unless a host opts in.
//
// mbox's decoration computation is synchronous, but a language's first use
// requires an async load. The resolution: `getLanguage` is a pure, synchronous
// cache read (safe to call from a decoration provider, which runs on every
// update); the `extension` (a ViewPlugin, wired into a plugin's own
// `extensions`) scans the document for code block info strings, kicks off
// `ensureLanguageLoaded` for each, and once a load resolves, dispatches an
// empty transaction to every live view -- which is enough to make
// `EditorView.decorations.of((view) => ...)`-style providers recompute and
// pick up the now-cached language.

export interface CodeBlockKitLanguageLoaderOptions {
  /** Restrict matching to these language names/aliases/extensions; omit to
   * consider the full @codemirror/language-data registry. */
  languages?: readonly string[];
  onLoadError?: (languageId: string, error: unknown) => void;
  /** How to read the code block string passed to getLanguage/ensureLanguageLoaded:
   * `"infoString"` (default) treats it as a fenced block's info string, where only
   * the first whitespace-separated token is the language id/filename (trailing
   * text is metadata, e.g. `ts title="demo"`). `"fileName"` treats the whole
   * trimmed string as one filename -- for callers like scrapbox whose code block
   * string is always a bare filename that may itself contain spaces. Both
   * modes reject line terminators; filename mode only trims surrounding
   * horizontal whitespace. */
  infoValueKind?: "infoString" | "fileName";
}

export interface CodeBlockKitLanguageLoader {
  /** The language already loaded for this info string, or null when
   * unsupported OR not yet loaded. Never triggers a load itself. */
  getLanguage(infoValue: string): Language | null;
  /** Starts loading the language for this info string unless it's already
   * loading, loaded, or has already failed (failed loads are not retried
   * within this loader's lifetime). Resolves once settled, or immediately if
   * there's nothing to load -- safe to call redundantly, and safe to await
   * in tests. Never rejects: a load failure is reported through
   * `onLoadError`, and a throwing reporter or view dispatch is contained. */
  ensureLanguageLoaded(infoValue: string): Promise<void>;
  /** Wire this into a plugin's `extensions`: drives background loading for
   * every code block info string `getCodeBlockInfoValues` finds in the
   * document, and re-dispatches once a language finishes loading. */
  extension: Extension;
}

type LoadState =
  | { status: "loading"; promise: Promise<Language> }
  | { status: "loaded"; language: Language }
  | { status: "failed" };

/**
 * Settings are written by people, so permit surrounding whitespace. A line
 * terminator is rejected rather than trimmed: it is almost certainly a
 * malformed setting, and must not turn into a valid language name.
 */
function normalizeConfiguredLanguageName(value: string): string | null {
  if (/\r|\n/.test(value)) {
    return null;
  }
  return value.trim().toLowerCase();
}

/**
 * Parser output has already passed the info-string/file-name parsing boundary,
 * which rejects line terminators and handles its own whitespace rules. Do not
 * alter that token here.
 */
function normalizeParsedLanguageName(value: string): string {
  return value.toLowerCase();
}

function getCacheKey(description: LanguageDescription): string {
  return description.name.toLowerCase();
}

/**
 * The one resolution rule both the `languages` option and the runtime lookup
 * share: names and aliases first, then filenames, then a bare extension
 * (`py`, `mjs`) -- the option's documented "names/aliases/extensions". A test
 * holds the registry to "no extension is also someone else's name/alias", so
 * the ordering cannot silently repurpose a token.
 */
function matchLanguageDescription(
  pool: readonly LanguageDescription[],
  languageId: string,
  fileName: string,
): LanguageDescription | null {
  return (
    LanguageDescription.matchLanguageName(pool, languageId, false) ??
    LanguageDescription.matchFilename(pool, fileName) ??
    pool.find((description) => description.extensions.includes(languageId)) ??
    null
  );
}

function createAllowedDescriptions(languageIds: readonly string[] | undefined): LanguageDescription[] {
  if (!languageIds) {
    return [...codeMirrorLanguages];
  }

  const descriptions = new Map<string, LanguageDescription>();
  for (const languageId of languageIds) {
    const token = normalizeConfiguredLanguageName(languageId);
    if (!token) {
      continue;
    }
    const description = matchLanguageDescription(codeMirrorLanguages, token, token);
    if (description) {
      descriptions.set(getCacheKey(description), description);
    }
  }
  return [...descriptions.values()];
}

function findLanguageDescription(
  descriptions: readonly LanguageDescription[],
  infoValue: string,
  infoValueKind: "infoString" | "fileName",
): { languageId: string; description: LanguageDescription } | null {
  const token = infoValueKind === "fileName" ? parseCodeBlockKitFileName(infoValue) : parseCodeBlockKitInfoString(infoValue)?.value;
  if (!token) {
    return null;
  }

  const languageId = normalizeParsedLanguageName(token);
  const description = matchLanguageDescription(descriptions, languageId, token);

  return description ? { languageId, description } : null;
}

/**
 * How one notation's highlight plugin reads and resolves its info values: the
 * synchronous default resolver, and the loader's parsing mode for the same
 * string. They describe ONE string shape, so they travel as one unit --
 * handing the loader a different mode than the sync resolver assumes is how
 * the two paths would quietly disagree about the same document.
 */
export interface CodeBlockKitHighlightLanguageSource {
  getLanguageSync: (infoValue: string) => Language | null;
  infoValueKind?: "infoString" | "fileName";
}

export interface CodeBlockKitHighlightLanguages {
  getLanguage: (infoValue: string) => Language | null;
  /** Empty on the synchronous path; the loader's scanning extension otherwise. */
  extensions: readonly Extension[];
}

/**
 * The one branch every notation's highlight plugin shares: omitting
 * `languages` stays on the synchronous resolver with no extension, `"all"`
 * opens the whole registry, and a list restricts it, with `onLoadError`
 * passed through. What is NOT shared -- which info values a document
 * contributes -- each notation states through `getCodeBlockInfoValues`.
 */
export function createCodeBlockKitHighlightLanguages(
  getCodeBlockInfoValues: (state: EditorState) => Iterable<string>,
  source: CodeBlockKitHighlightLanguageSource,
  options: { languages?: readonly string[] | "all"; onLoadError?: (languageId: string, error: unknown) => void },
): CodeBlockKitHighlightLanguages {
  if (!options.languages) {
    return { getLanguage: source.getLanguageSync, extensions: [] };
  }

  const loader = createCodeBlockKitLanguageLoader(getCodeBlockInfoValues, {
    ...(options.languages === "all" ? {} : { languages: options.languages }),
    onLoadError: options.onLoadError,
    ...(source.infoValueKind ? { infoValueKind: source.infoValueKind } : {}),
  });
  return { getLanguage: loader.getLanguage, extensions: [loader.extension] };
}

export function createCodeBlockKitLanguageLoader(
  getCodeBlockInfoValues: (state: EditorState) => Iterable<string>,
  options: CodeBlockKitLanguageLoaderOptions = {},
): CodeBlockKitLanguageLoader {
  const descriptions = createAllowedDescriptions(options.languages);
  const infoValueKind = options.infoValueKind ?? "infoString";
  const loads = new Map<string, LoadState>();
  const liveViews = new Set<EditorView>();

  function getLanguage(infoValue: string): Language | null {
    const match = findLanguageDescription(descriptions, infoValue, infoValueKind);
    if (!match) {
      return null;
    }
    const state = loads.get(getCacheKey(match.description));
    return state?.status === "loaded" ? state.language : null;
  }

  function ensureLanguageLoaded(infoValue: string): Promise<void> {
    const match = findLanguageDescription(descriptions, infoValue, infoValueKind);
    if (!match) {
      return Promise.resolve();
    }

    const { languageId, description } = match;
    const key = getCacheKey(description);
    const current = loads.get(key);
    if (current) {
      return current.status === "loading" ? current.promise.then(() => {}, () => {}) : Promise.resolve();
    }

    const promise = description.load().then((support) => support.language);
    loads.set(key, { status: "loading", promise });

    return promise.then(
      (language) => {
        loads.set(key, { status: "loaded", language });
        for (const view of liveViews) {
          try {
            view.dispatch({});
          } catch {
            // One view's dispatch failure (e.g. a broken update listener)
            // must not keep the remaining views from hearing about the
            // loaded language, nor break this promise's settle contract.
          }
        }
      },
      (error) => {
        loads.set(key, { status: "failed" });
        try {
          options.onLoadError?.(languageId, error);
        } catch {
          // Same contract as the core's onDecorationError: a broken
          // reporter cannot reject the promise the caller fired and forgot.
        }
      },
    );
  }

  class CodeBlockLanguageLoaderPlugin {
    private readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      liveViews.add(view);
      this.scan(view.state);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) {
        this.scan(update.state);
      }
    }

    scan(state: EditorState): void {
      for (const infoValue of getCodeBlockInfoValues(state)) {
        void ensureLanguageLoaded(infoValue);
      }
    }

    destroy(): void {
      liveViews.delete(this.view);
    }
  }

  return {
    getLanguage,
    ensureLanguageLoaded,
    extension: ViewPlugin.fromClass(CodeBlockLanguageLoaderPlugin),
  };
}
