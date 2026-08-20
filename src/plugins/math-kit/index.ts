import type { MboxThemeSpec } from "../../editor/plugin.js";

/**
 * The renderer call signature GFM math and Scrapbox formulas share verbatim
 * (each namespace publishes its own identically-shaped interface; this
 * structural type keeps the kernel free of either). `providesAccessibleMath`
 * declares that every DOM node the renderer returns already exposes an
 * accessible mathematical equivalent, suppressing the hidden-source fallback.
 */
interface MathKitRenderer {
  (expression: string): HTMLElement;
  providesAccessibleMath?: boolean;
}

/**
 * Fill a math widget's element: the rendered expression, `role="math"`, and a
 * visually hidden TeX source for assistive technology unless the renderer
 * declares its own accessible equivalent. Without a renderer, or when the
 * renderer throws, the raw source stays as the element's visible text instead.
 * The caller owns everything around this -- the element, its tag and classes,
 * inline/block variants, and which spans get a widget at all.
 */
export function populateMathElement(
  element: HTMLElement,
  expression: string,
  render: MathKitRenderer | undefined,
  sourceClassName: string,
): void {
  element.setAttribute("role", "math");
  if (!render) {
    element.textContent = expression;
    return;
  }

  try {
    element.appendChild(render(expression));
  } catch {
    // `onDecorationError` only receives failures while providers create or
    // lower specs. CodeMirror invokes WidgetType.toDOM() later, outside that
    // path, so reporting here would require a separate public error channel.
    // Keep this failure contained and make the source visible instead.
    element.textContent = expression;
    return;
  }

  // Do not inspect renderer output to guess whether it contains MathML: that
  // is brittle. An unconditional hidden source would make capable renderers
  // announce the equation twice. The renderer declares the capability;
  // unmarked renderers receive this fallback, so AT is never left with no
  // mathematical equivalent.
  if (!render.providesAccessibleMath) {
    const source = document.createElement("span");
    source.className = sourceClassName;
    source.textContent = expression;
    element.appendChild(source);
  }
}

/** The visually-hidden treatment for the fallback source span: off-screen for
 * sighted users, present for assistive technology. */
export function visuallyHiddenSourceTheme(sourceClassName: string): MboxThemeSpec {
  return {
    [`.${sourceClassName}`]: {
      border: "0",
      clip: "rect(0 0 0 0)",
      height: "1px",
      margin: "-1px",
      overflow: "hidden",
      padding: "0",
      position: "absolute",
      whiteSpace: "nowrap",
      width: "1px",
    },
  };
}
