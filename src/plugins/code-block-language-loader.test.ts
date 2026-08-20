import { LanguageDescription } from "@codemirror/language";
import { languages as codeMirrorLanguages } from "@codemirror/language-data";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCodeBlockKitHighlightLanguages, createCodeBlockKitLanguageLoader } from "./code-block-language-loader.js";

function noInfoValues() {
  return [];
}

describe("createCodeBlockKitHighlightLanguages", () => {
  const getLanguageSync = () => null;

  it("stays on the given synchronous resolver, with no extension, when languages is omitted", () => {
    const languages = createCodeBlockKitHighlightLanguages(noInfoValues, { getLanguageSync }, {});
    expect(languages.getLanguage).toBe(getLanguageSync);
    expect(languages.extensions).toEqual([]);
  });

  it("switches to a registry-backed resolver and its scanning extension when languages is given", () => {
    const languages = createCodeBlockKitHighlightLanguages(noInfoValues, { getLanguageSync }, { languages: "all" });
    expect(languages.getLanguage).not.toBe(getLanguageSync);
    expect(languages.extensions).toHaveLength(1);
  });
});

describe("createCodeBlockKitLanguageLoader", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null for an info string before any load has been requested", () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    expect(loader.getLanguage("python")).toBeNull();
  });

  it("loads a language by its exact name and returns it from getLanguage afterward", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await loader.ensureLanguageLoaded("python");
    expect(loader.getLanguage("python")).not.toBeNull();
  });

  it("loads a language by one of its aliases", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await loader.ensureLanguageLoaded("rb");
    expect(loader.getLanguage("rb")).not.toBeNull();
  });

  it("loads a language matched from a filename-style info string", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await loader.ensureLanguageLoaded("script.py");
    expect(loader.getLanguage("script.py")).not.toBeNull();
  });

  it("shares the cache across aliases that resolve to the same language", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await loader.ensureLanguageLoaded("rb");
    // "ruby" was never explicitly loaded, but it resolves to the same
    // LanguageDescription as "rb", so it's already available.
    expect(loader.getLanguage("ruby")).not.toBeNull();
  });

  it("never loads anything for an unsupported language, and getLanguage stays null", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await loader.ensureLanguageLoaded("totally-not-a-real-language");
    expect(loader.getLanguage("totally-not-a-real-language")).toBeNull();
  });

  it("resolves immediately for an empty info string", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await expect(loader.ensureLanguageLoaded("")).resolves.toBeUndefined();
  });

  it.each(["ts\r", "ts\n", "ts\rfoo"])("does not start a load for a rejected info-string terminator: %j", async (infoValue) => {
    const loadSpy = vi.spyOn(LanguageDescription.prototype, "load");
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["typescript"] });

    await loader.ensureLanguageLoaded(infoValue);

    expect(loadSpy).not.toHaveBeenCalled();
    expect(loader.getLanguage(infoValue)).toBeNull();
  });

  it("restricts matching to the given whitelist, ignoring languages outside it", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["python"] });
    await loader.ensureLanguageLoaded("ruby");
    expect(loader.getLanguage("ruby")).toBeNull();
  });

  it("still resolves a whitelisted language", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["python"] });
    await loader.ensureLanguageLoaded("python");
    expect(loader.getLanguage("python")).not.toBeNull();
  });

  // The `languages` option and the runtime lookup accept the same token forms
  // (names, aliases, filenames). These rows pin the cross-form pairs: an entry
  // configured in one form still resolves a runtime value written in another.
  it("admits a configured filename-form entry, resolved at runtime by name", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["script.py"] });
    await loader.ensureLanguageLoaded("python");
    expect(loader.getLanguage("python")).not.toBeNull();
  });

  it("resolves a runtime filename under a whitelist configured by name", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["python"] });
    await loader.ensureLanguageLoaded("script.py");
    expect(loader.getLanguage("script.py")).not.toBeNull();
  });

  it.each(["py", "mjs"])("resolves the bare extension %j at runtime, as the option contract promises", async (extension) => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);
    await loader.ensureLanguageLoaded(extension);
    expect(loader.getLanguage(extension)).not.toBeNull();
  });

  it("admits a configured bare-extension entry, resolved at runtime by name", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["py"] });
    await loader.ensureLanguageLoaded("python");
    expect(loader.getLanguage("python")).not.toBeNull();
  });

  it("keeps names and aliases authoritative: no registry extension disagrees with a name match", () => {
    // The resolver tries names/aliases first and extensions last, so a token
    // that is both someone's name/alias and someone else's extension would
    // resolve by name and make the extension unreachable. This guard holds
    // the registry to "no such disagreement exists"; if @codemirror/language-data
    // ever adds one, this failure is the cue to decide the precedence on
    // purpose instead of inheriting it silently.
    for (const description of codeMirrorLanguages) {
      for (const extension of description.extensions) {
        const byName = LanguageDescription.matchLanguageName(codeMirrorLanguages, extension, false);
        if (byName && !byName.extensions.includes(extension)) {
          expect.fail(`"${extension}" is an extension of ${description.name} but a name/alias of ${byName.name}`);
        }
      }
    }
  });

  it("treats surrounding whitespace in configured language names like an unpadded setting", async () => {
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: [" javascript "] });
    await loader.ensureLanguageLoaded("javascript");
    expect(loader.getLanguage("javascript")).not.toBeNull();
  });

  it.each(["java\nscript", "typescript\n"])("does not turn a configured language name with a line terminator into an allowed entry: %j", async (languageId) => {
    const loadSpy = vi.spyOn(LanguageDescription.prototype, "load");
    // A newline in a hand-written setting is a typo, not padding. Rejecting it
    // keeps it from silently changing which languages the allowlist enables.
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: [languageId] });

    await loader.ensureLanguageLoaded("typescript");

    expect(loadSpy).not.toHaveBeenCalled();
    expect(loader.getLanguage("typescript")).toBeNull();
  });

  describe("with infoValueKind: \"fileName\"", () => {
    it("resolves a filename containing spaces, unlike the default infoString interpretation", async () => {
      const infoStringLoader = createCodeBlockKitLanguageLoader(noInfoValues);
      await infoStringLoader.ensureLanguageLoaded("my script.py");
      expect(infoStringLoader.getLanguage("my script.py")).toBeNull();

      const fileNameLoader = createCodeBlockKitLanguageLoader(noInfoValues, { infoValueKind: "fileName" });
      await fileNameLoader.ensureLanguageLoaded("my script.py");
      expect(fileNameLoader.getLanguage("my script.py")).not.toBeNull();
    });

    it.each(["a.ts\r", "a.ts\n", "my\rfile.ts"])("does not start a load for a rejected filename terminator: %j", async (fileName) => {
      const loadSpy = vi.spyOn(LanguageDescription.prototype, "load");
      const loader = createCodeBlockKitLanguageLoader(noInfoValues, { languages: ["typescript"], infoValueKind: "fileName" });

      await loader.ensureLanguageLoaded(fileName);

      expect(loadSpy).not.toHaveBeenCalled();
      expect(loader.getLanguage(fileName)).toBeNull();
    });
  });

  it("calls onLoadError and leaves the language unavailable when a load rejects", async () => {
    const loadError = new Error("network down");
    vi.spyOn(LanguageDescription.prototype, "load").mockRejectedValueOnce(loadError);
    const onLoadError = vi.fn();

    const loader = createCodeBlockKitLanguageLoader(noInfoValues, { onLoadError });
    await loader.ensureLanguageLoaded("ruby");

    expect(loader.getLanguage("ruby")).toBeNull();
    expect(onLoadError).toHaveBeenCalledWith("ruby", loadError);
  });

  it("settles instead of rejecting when onLoadError itself throws", async () => {
    vi.spyOn(LanguageDescription.prototype, "load").mockRejectedValueOnce(new Error("network down"));
    const loader = createCodeBlockKitLanguageLoader(noInfoValues, {
      onLoadError: () => {
        throw new Error("broken reporter");
      },
    });

    await expect(loader.ensureLanguageLoaded("ruby")).resolves.toBeUndefined();
    expect(loader.getLanguage("ruby")).toBeNull();
  });

  it("does not retry a failed load on a later call", async () => {
    const loadSpy = vi.spyOn(LanguageDescription.prototype, "load").mockRejectedValueOnce(new Error("network down"));
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);

    await loader.ensureLanguageLoaded("ruby");
    await loader.ensureLanguageLoaded("ruby");

    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it("calls load() only once when ensureLanguageLoaded is called concurrently for the same language, including via an alias", async () => {
    const loadSpy = vi.spyOn(LanguageDescription.prototype, "load");
    const loader = createCodeBlockKitLanguageLoader(noInfoValues);

    // "ruby" and "rb" resolve to the same LanguageDescription; none of these
    // three calls has resolved yet when the next one starts.
    await Promise.all([
      loader.ensureLanguageLoaded("ruby"),
      loader.ensureLanguageLoaded("ruby"),
      loader.ensureLanguageLoaded("rb"),
    ]);

    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(loader.getLanguage("ruby")).not.toBeNull();
    expect(loader.getLanguage("rb")).not.toBeNull();
  });
});
