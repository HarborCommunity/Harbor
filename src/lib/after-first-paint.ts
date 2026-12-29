/** A page that nobody sees may get no frames at all, a hidden Harbor in WebKit for example. */
const WITHOUT_FRAMES_MS = 3_000;

/** Runs `then` after two frames, or after a moment when no frames come. Returns its cancel. */
export function afterFirstPaint(then: () => void): () => void {
  let frame = 0;
  const cancel = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  const run = () => {
    cancel();
    then();
  };
  const timer = setTimeout(run, WITHOUT_FRAMES_MS);
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(run);
  });
  return cancel;
}
