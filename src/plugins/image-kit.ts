import { WidgetType } from "@codemirror/view";
import type { MboxDecorationSpec, MboxThemeSpec } from "../editor/plugin.js";
import { canReplaceInlineNotation, type InlineNotationSource } from "./inline-notation-kit.js";

export type ImageKitRenderMode = "token" | "preview";

export interface ImageKitClassNames {
  image: string;
  token: string;
  preview: string;
  element: string;
}

export interface ImageKitMeasureClassNames {
  measure: string;
}

export interface ImageKitImage {
  src: string;
  alt?: string;
  text?: string;
  link?: string;
  /** Additive: appended after the widget's own base class(es), never replaces them. */
  className?: string;
}

export interface ImageKitInfo extends ImageKitImage {
  from: number;
  to: number;
}

export interface ImageKitWidgetFactories {
  token?: (image: ImageKitImage, classNames: ImageKitClassNames) => WidgetType;
  preview?: (image: ImageKitImage, classNames: ImageKitClassNames) => WidgetType;
  measure?: (
    image: ImageKitImage,
    classNames: ImageKitClassNames,
    measureClassNames: ImageKitMeasureClassNames,
  ) => WidgetType;
}

function imageClassNameSuffix(image: ImageKitImage): string {
  return image.className ? ` ${image.className}` : "";
}

// By value, not by object identity: a caller passing a fresh class-name
// literal per decoration pass must not force a DOM rebuild on every update.
function sameClassNames(a: ImageKitClassNames, b: ImageKitClassNames): boolean {
  return a.image === b.image && a.token === b.token && a.preview === b.preview && a.element === b.element;
}

function createImageElement(src: string, alt: string, className: string): HTMLImageElement {
  const image = document.createElement("img");
  image.className = className;
  image.src = src;
  image.alt = alt;
  image.loading = "lazy";
  image.decoding = "async";
  return image;
}

/**
 * The one figure both the visible preview and the hidden measure render: same
 * alt, same link wrapper, so the reserved size cannot drift from what the
 * preview actually occupies (a failed load renders alt text; host CSS may
 * style the anchor). `hidden` only flips the accessibility affordances.
 */
function createFigure(image: ImageKitImage, figureClassName: string, elementClassName: string, hidden: boolean): HTMLElement {
  const figure = document.createElement("figure");
  figure.className = figureClassName;
  figure.dataset.src = image.src;
  if (image.alt !== undefined) {
    figure.dataset.alt = image.alt;
  }
  if (hidden) {
    figure.setAttribute("aria-hidden", "true");
  } else {
    figure.setAttribute("role", "figure");
  }

  const element = createImageElement(image.src, image.alt ?? "", elementClassName);
  if (image.link) {
    const anchor = document.createElement("a");
    anchor.setAttribute("href", image.link);
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noreferrer");
    if (hidden) {
      anchor.tabIndex = -1;
    }
    anchor.appendChild(element);
    figure.appendChild(anchor);
  } else {
    figure.appendChild(element);
  }
  return figure;
}

export class ImageKitTokenWidget extends WidgetType {
  constructor(
    private readonly image: ImageKitImage,
    private readonly classNames: ImageKitClassNames,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof ImageKitTokenWidget &&
      this.constructor === other.constructor &&
      this.image.src === other.image.src &&
      this.image.alt === other.image.alt &&
      this.image.text === other.image.text &&
      this.image.link === other.image.link &&
      this.image.className === other.image.className &&
      sameClassNames(this.classNames, other.classNames)
    );
  }

  toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = `${this.classNames.image} ${this.classNames.token}${imageClassNameSuffix(this.image)}`;
    element.dataset.src = this.image.src;
    if (this.image.alt !== undefined) {
      element.dataset.alt = this.image.alt;
    }
    if (this.image.link) {
      element.dataset.link = this.image.link;
    }
    element.textContent = this.image.text ?? this.image.alt ?? this.image.src;
    return element;
  }
}

export class ImageKitPreviewWidget extends WidgetType {
  constructor(
    private readonly image: ImageKitImage,
    private readonly classNames: ImageKitClassNames,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof ImageKitPreviewWidget &&
      this.constructor === other.constructor &&
      this.image.src === other.image.src &&
      this.image.alt === other.image.alt &&
      this.image.link === other.image.link &&
      this.image.className === other.image.className &&
      sameClassNames(this.classNames, other.classNames)
    );
  }

  toDOM(): HTMLElement {
    return createFigure(
      this.image,
      `${this.classNames.image} ${this.classNames.preview}${imageClassNameSuffix(this.image)}`,
      this.classNames.element,
      false,
    );
  }
}

const measureObserverKey = Symbol("mboxMeasureObserver");

type MeasureFigure = HTMLElement & { [measureObserverKey]?: ResizeObserver };

/**
 * The hidden measure figure that reserves the preview's HEIGHT while its line
 * shows raw syntax, and cancels its own inline advance so the raw text is not
 * shoved sideways. A host cannot cancel that width itself: it is responsive,
 * so the host does not know it.
 *
 * The figure stays in normal flow, because its sizing has to resolve against
 * the real content width: a wrapper that could clip it would become its
 * containing block and collapse the width, taking the height with it. Instead
 * its rendered width is pulled back with a negative inline-end margin, and a
 * ResizeObserver keeps that margin in step as the content width changes.
 * Where ResizeObserver is unavailable the margin stays 0 and the figure
 * degrades to reserving its width as well.
 *
 * A subclass that overrides {@link destroy} must call `super.destroy(dom)` so
 * the observer disconnects. A subclass that wants the old width-reserving
 * figure overrides `toDOM` to `return this.renderFigure()`.
 */
export class ImageKitMeasureWidget extends WidgetType {
  constructor(
    private readonly image: ImageKitImage,
    private readonly classNames: ImageKitClassNames,
    private readonly measureClassNames: ImageKitMeasureClassNames,
  ) {
    super();
  }

  eq(other: WidgetType): boolean {
    return (
      other instanceof ImageKitMeasureWidget &&
      this.constructor === other.constructor &&
      this.image.src === other.image.src &&
      this.image.alt === other.image.alt &&
      this.image.link === other.image.link &&
      this.image.className === other.image.className &&
      sameClassNames(this.classNames, other.classNames) &&
      this.measureClassNames.measure === other.measureClassNames.measure
    );
  }

  toDOM(): HTMLElement {
    const figure = this.renderFigure();
    figure.style.marginInlineEnd = "0px";

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(([entry]) => {
        // `borderBoxSize` is the LAYOUT size, the same coordinate space as
        // margin. `getBoundingClientRect()` reports the post-transform visual
        // size, so under an ancestor `transform: scale(...)` cancelling by it
        // would leave a stale advance. The margin does not change the observed
        // border-box size, so this cannot feed back into a resize loop; the
        // equality guard also skips redundant style writes.
        const inlineSize = entry?.borderBoxSize?.[0]?.inlineSize ?? figure.offsetWidth;
        const marginInlineEnd = `-${inlineSize}px`;
        if (figure.style.marginInlineEnd !== marginInlineEnd) {
          figure.style.marginInlineEnd = marginInlineEnd;
        }
      });
      observer.observe(figure);
      (figure as MeasureFigure)[measureObserverKey] = observer;
    }
    return figure;
  }

  destroy(dom: HTMLElement): void {
    (dom as MeasureFigure)[measureObserverKey]?.disconnect();
  }

  /**
   * The hidden, correctly-sized preview figure whose intrinsic size reserves the
   * space the visible preview would occupy. Exposed so a subclass can reuse or
   * customize it (e.g. to reserve the width too, skipping the cancelling
   * margin) without re-deriving the class list and image attributes.
   */
  protected renderFigure(): HTMLElement {
    return createFigure(
      this.image,
      `${this.classNames.image} ${this.classNames.preview} ${this.measureClassNames.measure}${imageClassNameSuffix(this.image)}`,
      this.classNames.element,
      true,
    );
  }
}

function imageDataForWidget(image: ImageKitInfo): ImageKitImage {
  const { from: _from, to: _to, ...imageData } = image;
  return imageData;
}

export function createImageKitSpecs(
  images: ImageKitInfo[],
  active: boolean,
  source: InlineNotationSource,
  classNames: ImageKitClassNames,
  measureClassNames: ImageKitMeasureClassNames,
  renderMode: ImageKitRenderMode,
  widgetFactories: ImageKitWidgetFactories = {},
): MboxDecorationSpec[] {
  const tokenWidget = widgetFactories.token ?? ((image, classNames) => new ImageKitTokenWidget(image, classNames));
  const previewWidget = widgetFactories.preview ?? ((image, classNames) => new ImageKitPreviewWidget(image, classNames));
  const measureWidget =
    widgetFactories.measure ??
    ((image, classNames, measureClassNames) => new ImageKitMeasureWidget(image, classNames, measureClassNames));

  return images.flatMap((image): MboxDecorationSpec[] => {
    const widgetImage = imageDataForWidget(image);

    // See canReplaceInlineNotation: this is the image-kit route, rather than
    // the shared link/footnote route. Section 8A will render its hidden lines.
    if (!canReplaceInlineNotation(image, source)) {
      return [];
    }

    if (active) {
      return renderMode === "preview"
        ? [
            {
              type: "widget",
              from: image.from,
              widget: measureWidget(widgetImage, classNames, measureClassNames),
              side: -1,
            },
          ]
        : [];
    }

    return [
      {
        type: "replace",
        from: image.from,
        to: image.to,
        widget:
          renderMode === "preview"
            ? previewWidget(widgetImage, classNames)
            : tokenWidget(widgetImage, classNames),
      },
    ];
  });
}

export function imageKitTheme(classNames: ImageKitClassNames, measureClassNames: ImageKitMeasureClassNames): MboxThemeSpec {
  return {
    [`.${classNames.preview}`]: {
      display: "inline-block",
      margin: "0",
      verticalAlign: "top",
    },
    [`.${measureClassNames.measure}`]: {
      display: "inline-block",
      margin: "0",
      verticalAlign: "top",
      visibility: "hidden",
      pointerEvents: "none",
    },
    [`.${classNames.element}`]: {
      display: "block",
      height: "auto",
    },
  };
}
