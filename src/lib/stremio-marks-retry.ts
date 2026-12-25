import { readActiveStremioAuthKey } from "./auth";
import { narrowMediaType } from "./cinemeta";
import { isMovieWatchedLocal } from "./movie-watched";
import { recentFailures } from "./recent-failures";
import { sendingInTurn } from "./send-waiting";
import { syncSeriesWatchedToStremio } from "./stremio-episode-watched";
import { unsentMarks, type UnsentMarks } from "./stremio-unsent-marks";
import { markMovieWatchedStremio } from "./stremio-watched-sync";

const EVERY_MS = 60_000;

const nameOf = ({ meta }: UnsentMarks) => meta.id;
const inTurn = sendingInTurn(nameOf);
const refused = recentFailures();
let sending = false;

async function sendAgain(): Promise<void> {
  const authKey = readActiveStremioAuthKey();
  if (sending || !authKey) return;
  sending = true;
  await inTurn(unsentMarks(), async (title) => {
    if (readActiveStremioAuthKey() !== authKey) return "stop";
    const { meta, cid } = title;
    const name = `${authKey} ${nameOf(title)}`;
    if (refused.has(name)) return "skipped";
    const sent =
      narrowMediaType(meta.type) === "movie"
        ? await markMovieWatchedStremio(authKey, meta, cid, isMovieWatchedLocal(cid))
        : await syncSeriesWatchedToStremio(meta, cid);
    if (sent) return "done";
    refused.add(name);
    return "failed";
  }).finally(() => (sending = false));
}

/** Sends what was marked while the Stremio account did not answer. */
export function startMarksRetry(): () => void {
  const send = () => void sendAgain().catch(() => {});
  send();
  const timer = window.setInterval(send, EVERY_MS);
  window.addEventListener("online", send);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("online", send);
  };
}
