// Audience-resilience checks: the abusive inputs a first-time user produces —
// pasting a whole document at once, mashing undo/redo — must leave the editor
// with a consistent document and consistent decorations. No timing assertions:
// only end-state document text and rendered decoration counts.
import { expect, test } from "@playwright/test";
import { currentEditorDoc, openLayoutFixture, setDoc, setSelection } from "../kit/helpers";

test("a large pasted document lands whole, decorates, and reaches its end", async ({ page }) => {
  await openLayoutFixture(page);
  await setDoc(page, "", 0, true);

  const body = Array.from({ length: 3000 }, (_, index) => `paragraph line ${index}`).join("\n");
  const pasted = `${body}\n- [ ] final task\nEND-OF-PASTE`;

  // A real paste event where the engine allows a synthetic one (Chromium,
  // WebKit). Firefox dispatches the event but hands CodeMirror no readable
  // clipboardData, so the same bulk single-transaction insert goes through the
  // insertText input path instead. The paste handler is synchronous, so the
  // same evaluate can report whether it took.
  const pasteApplied = await page.evaluate((text) => {
    const content = document.querySelector(".cm-content");
    if (!content) {
      throw new Error("No editor content element");
    }
    const data = new DataTransfer();
    data.setData("text/plain", text);
    content.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    const view = window.__mboxLayoutFixture?.view as { state: { doc: { length: number } } } | undefined;
    return (view?.state.doc.length ?? 0) > 0;
  }, pasted);
  if (!pasteApplied) {
    await page.keyboard.insertText(pasted);
  }

  await expect.poll(() => currentEditorDoc(page)).toBe(pasted);

  await page.evaluate((length) => {
    window.__mboxLayoutFixture?.scrollIntoView(length);
  }, pasted.length);

  // The caret sits at the end of the paste, so the final line is raw and the
  // task line above it is idle — its checkbox must render even at the far end
  // of a large single-transaction insert.
  await expect(page.locator(".cm-line", { hasText: "END-OF-PASTE" })).toBeVisible();
  await expect(page.locator(".mbox-task-checkbox")).toHaveCount(1);
});

test("undo and redo mashing round-trips the document and its decorations", async ({ page }) => {
  await openLayoutFixture(page);
  await setDoc(page, "- [ ] alpha\nplain", 17, true);
  await expect(page.locator(".mbox-task-checkbox")).toHaveCount(1);

  // No "[" in the typed text: the bracket auto-close plugin would add its own
  // "]" and this test is about history, not bracket behavior.
  await page.keyboard.type(" tail");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second line");
  const afterEdits = await currentEditorDoc(page);
  expect(afterEdits).toBe("- [ ] alpha\nplain tail\nsecond line");

  // More presses than there are history entries: the surplus must be no-ops,
  // not corruption. (The fixture's own setDoc is a plain dispatch, so the mash
  // can legitimately step past it — hence round-trip assertions, not equality
  // with the seeded document.)
  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press("ControlOrMeta+z");
  }
  expect(await currentEditorDoc(page)).not.toBe(afterEdits);

  for (let press = 0; press < 12; press += 1) {
    await page.keyboard.press("ControlOrMeta+Shift+KeyZ");
  }
  expect(await currentEditorDoc(page)).toBe(afterEdits);

  // Decorations must be consistent with the restored text: with the caret on
  // the last line, alpha's checkbox renders; with the caret on alpha itself,
  // the raw syntax replaces it.
  await expect(page.locator(".mbox-task-checkbox")).toHaveCount(1);
  await setSelection(page, 2);
  await expect(page.locator(".mbox-task-checkbox")).toHaveCount(0);
});
