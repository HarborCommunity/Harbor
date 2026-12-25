/**
 * Hides a decorative picture that could not be loaded instead of showing the browser's torn-picture
 * icon. One with alt text stays, since the browser shows that text in its place.
 */
export function hideFailedImages(doc: Document = document): void {
  const mark = (failed: boolean) => (event: Event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    if (failed && !image.alt) image.dataset.failed = "";
    else if (image.dataset.failed !== undefined) delete image.dataset.failed;
  };
  // Neither event bubbles, so both are caught on the way down.
  doc.addEventListener("error", mark(true), true);
  doc.addEventListener("load", mark(false), true);
}
