import {
  autocompletion,
  closeCompletion,
  completionKeymap,
  completionStatus,
  insertCompletionText,
  moveCompletionSelection,
  pickedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { MboxPlugin, MboxThemeSpec } from "../../editor/plugin.js";

/**
 * The completion popup chrome mbox and Scrapbox share: the option/preview
 * class pair, the icon preview image, the Tab/Shift-Tab wiring, and the
 * autocompletion assembly. Everything notation-specific stays with the
 * caller -- the token grammar, the completion source, and (for Scrapbox's
 * icon press) a pure replacement resolver.
 */
export interface CompletionKitClassNames {
  option: string;
  optionWithPreview: string;
  preview: string;
  previewImage: string;
}

/** A candidate that may carry a preview icon in the popup. */
export interface CompletionKitOption extends Completion {
  iconUrl?: string;
}

/** The text edit a preview-icon press applies, in document offsets. */
export interface CompletionKitPreviewReplacement {
  from: number;
  to: number;
  insert: string;
}

/**
 * Computes the edit a press on a candidate's preview icon applies, from the
 * state at press time; return null to leave the press inert. Kept a pure
 * function on purpose: the kit owns the event wiring, view resolution, and
 * dispatch mechanics, so notation policy cannot leak into the chrome.
 */
export type CompletionKitPreviewResolver = (
  completion: Completion,
  state: EditorState,
) => CompletionKitPreviewReplacement | null;

export interface CompletionKitPluginOptions {
  classNames: CompletionKitClassNames;
  /** The notation's completion source; without one the plugin stays inert
   * (keymap and theme only), matching an editor built with no recommender. */
  source?: (context: CompletionContext) => CompletionResult | null;
  previewReplacement?: CompletionKitPreviewResolver;
}

export function completionKitOptionClass(completion: Completion, classNames: CompletionKitClassNames): string {
  return (completion as CompletionKitOption).iconUrl
    ? `${classNames.option} ${classNames.optionWithPreview}`
    : classNames.option;
}

export function renderCompletionKitPreview(
  completion: Completion,
  classNames: CompletionKitClassNames,
  view?: EditorView,
  previewReplacement?: CompletionKitPreviewResolver,
): HTMLElement | null {
  const { iconUrl } = completion as CompletionKitOption;
  if (!iconUrl) return null;

  const preview = document.createElement("span");
  preview.className = classNames.preview;

  const image = document.createElement("img");
  image.className = classNames.previewImage;
  image.src = iconUrl;
  image.alt = "";
  image.setAttribute("aria-hidden", "true");
  if (previewReplacement) {
    image.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const currentView = view ?? EditorView.findFromDOM(preview);
      if (!currentView) return;

      const replacement = previewReplacement(completion, currentView.state);
      if (!replacement) return;

      currentView.dispatch({
        ...insertCompletionText(currentView.state, replacement.insert, replacement.from, replacement.to),
        annotations: pickedCompletion.of(completion),
      });
      closeCompletion(currentView);
    });
  }
  preview.appendChild(image);

  return preview;
}

function completionKitTheme(classNames: CompletionKitClassNames): MboxThemeSpec {
  return {
    [`.cm-tooltip-autocomplete ul li.${classNames.optionWithPreview}`]: {
      alignItems: "center",
      display: "flex",
      gap: "8px",
    },
    [`.${classNames.preview}`]: {
      display: "inline-flex",
      flex: "0 0 auto",
      marginLeft: "auto",
    },
    [`.${classNames.previewImage}`]: {
      borderRadius: "2px",
      width: "24px",
      height: "24px",
      objectFit: "contain",
    },
  };
}

function runCompletionTab(view: EditorView, forward: boolean): boolean {
  return moveCompletionSelection(forward)(view) || completionStatus(view.state) !== null;
}

export function createCompletionKitPlugin(options: CompletionKitPluginOptions): MboxPlugin {
  const { classNames, source, previewReplacement } = options;
  return {
    extensions: source
      ? [
          autocompletion({
            icons: false,
            override: [source],
            addToOptions: [
              {
                position: 90,
                render: (completion, _state, view) => renderCompletionKitPreview(completion, classNames, view, previewReplacement),
              },
            ],
            optionClass: (completion) => completionKitOptionClass(completion, classNames),
          }),
        ]
      : [],
    keymap: [
      { key: "Tab", run: (view) => runCompletionTab(view, true) },
      { key: "Shift-Tab", run: (view) => runCompletionTab(view, false) },
      ...completionKeymap,
    ],
    theme: completionKitTheme(classNames),
  };
}
