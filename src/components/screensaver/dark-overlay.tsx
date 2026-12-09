import { useEffect, useState } from "react";
import { ScreensaverClockFace, useScreensaverClock } from "./screensaver-clock";

const CLOCK_OFFSETS = [
  { x: 0, y: 0 },
  { x: -8, y: 5 },
  { x: 6, y: -4 },
  { x: -4, y: -7 },
] as const;

export function DarkOverlay({
  visible,
  onDismiss,
  showClock,
}: {
  visible: boolean;
  onDismiss: () => void;
  showClock: boolean;
}) {
  return (
    <div
      role="presentation"
      aria-hidden
      onPointerDown={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      className={`fixed inset-0 z-[200] cursor-none select-none bg-black ${
        visible ? "" : "pointer-events-none"
      }`}
      style={{
        opacity: visible ? 1 : 0,
        transition: `opacity ${visible ? 900 : 420}ms ease-out`,
        willChange: "opacity",
      }}
    >
      {showClock && <DarkClock />}
    </div>
  );
}

function DarkClock() {
  const { time, date } = useScreensaverClock();
  const [position, setPosition] = useState(
    () => Math.floor(Date.now() / 60_000) % CLOCK_OFFSETS.length,
  );

  useEffect(() => {
    const id = window.setInterval(
      () => setPosition((current) => (current + 1) % CLOCK_OFFSETS.length),
      60_000,
    );
    return () => window.clearInterval(id);
  }, []);

  const offset = CLOCK_OFFSETS[position];
  return (
    <div
      className="absolute bottom-12 end-12"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        transition: "transform 28s ease-in-out",
      }}
    >
      <ScreensaverClockFace time={time} date={date} />
    </div>
  );
}
