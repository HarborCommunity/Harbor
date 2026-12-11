import { useEffect, useMemo, useRef, useState } from "react";
import { ambientVideoProps, markAmbientVideo } from "@/lib/ambient-video";
import { screensaverMediaSrc } from "@/lib/screensaver/media";
import type { ScreensaverMedia } from "@/lib/settings/types";

export function CustomMediaOverlay({
  media,
  playlist,
  rotationSeconds,
  visible,
  onDismiss,
  onFail,
}: {
  media: ScreensaverMedia;
  playlist: ScreensaverMedia[];
  rotationSeconds: number;
  visible: boolean;
  onDismiss: () => void;
  onFail: (id: string) => void;
}) {
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  const playlistIds = useMemo(() => playlist.map((item) => item.id).join("\u0000"), [playlist]);
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.max(
      0,
      playlist.findIndex((item) => item.id === media.id),
    ),
  );
  const current = playlist[currentIndex] ?? media;
  const [displayed, setDisplayed] = useState(current);
  const src = screensaverMediaSrc(displayed.path);
  const mediaRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const video = mediaRef.current;
    if (!video) return;
    if (visible) void video.play().catch(() => {});
    else video.pause();
  }, [visible, displayed.id]);

  useEffect(() => {
    setCurrentIndex(
      Math.max(
        0,
        playlist.findIndex((item) => item.id === media.id),
      ),
    );
  }, [media.id, playlistIds]);

  useEffect(() => {
    if (!visible || rotationSeconds === 0 || playlist.length < 2) return;
    const id = window.setInterval(
      () => setCurrentIndex((index) => (index + 1) % playlist.length),
      rotationSeconds * 1000,
    );
    return () => window.clearInterval(id);
  }, [visible, rotationSeconds, playlist.length]);

  useEffect(() => {
    if (current.id === displayed.id) return;
    const nextSrc = screensaverMediaSrc(current.path);
    let cancelled = false;
    const showWhenReady = () => {
      if (!cancelled) setDisplayed(current);
    };

    if (current.kind === "video") {
      const video = document.createElement("video");
      video.preload = "auto";
      video.muted = true;
      markAmbientVideo(video);
      video.oncanplay = showWhenReady;
      video.onerror = () => {
        if (!cancelled) onFailRef.current(current.id);
      };
      video.src = nextSrc;
      video.load();
      return () => {
        cancelled = true;
        video.oncanplay = null;
        video.onerror = null;
        video.removeAttribute("src");
        video.load();
      };
    }

    const image = new Image();
    image.onload = showWhenReady;
    image.onerror = () => {
      if (!cancelled) onFailRef.current(current.id);
    };
    image.src = nextSrc;
    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
    };
  }, [current, displayed.id]);

  return (
    <div
      role="presentation"
      aria-hidden
      onPointerDown={(e) => {
        e.preventDefault();
        onDismiss();
      }}
      className={`fixed inset-0 z-[200] cursor-none select-none overflow-hidden bg-black ${
        visible ? "" : "pointer-events-none"
      }`}
      style={{
        // Never hide the screensaver while a new image is loading. Doing so
        // briefly exposed the page underneath and made rotations look blank.
        opacity: visible ? 1 : 0,
        transition: `opacity ${visible ? 900 : 420}ms ease-out`,
        willChange: "opacity",
      }}
    >
      {displayed.kind === "video" ? (
        <video
          {...ambientVideoProps}
          key={src}
          ref={(el) => {
            mediaRef.current = el;
            if (el) el.muted = true;
          }}
          src={src}
          autoPlay
          loop
          muted
          playsInline
          disablePictureInPicture
          onError={() => onFailRef.current(displayed.id)}
          className="h-full w-full object-cover"
        />
      ) : (
        <img
          key={src}
          src={src}
          alt=""
          draggable={false}
          onError={() => onFailRef.current(displayed.id)}
          className="h-full w-full object-cover"
        />
      )}
    </div>
  );
}
