"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/analytics";
import type { Locale } from "@/lib/i18n/config";
import {
  selectStageLabTrailer,
  stageLabWatchUrl,
  STAGELAB_PORTRAIT_QUERY,
  type StageLabVideoAsset,
} from "@/lib/stagelab-landing-media";
import { detectStageLabPlatform } from "@/lib/stagelab-start";
import { eventContext } from "./StageLabStartActions";

type Props = {
  locale: Locale;
  playLabel: string;
  trailerTitle: string;
  watchLabel: string;
} & (
  | { pageId: "stagelab_start"; walkthrough?: never }
  | { pageId: "stagelab_product"; walkthrough: { video: StageLabVideoAsset; label: string; title: string; back: string } }
);

const wide = selectStageLabTrailer(false);
const portrait = selectStageLabTrailer(true);
const hasPortrait = portrait !== wide;

export function StageLabVideo({ locale, pageId, playLabel, trailerTitle, watchLabel, walkthrough }: Props) {
  const [playing, setPlaying] = useState<StageLabVideoAsset | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const switchButton = useRef<HTMLButtonElement>(null);
  const posterButton = useRef<HTMLButtonElement>(null);
  const iframe = useRef<HTMLIFrameElement>(null);
  const interacted = useRef(false);
  const showingWalkthrough = walkthrough && playing?.youtubeId === walkthrough.video.youtubeId;

  // Before play the browser selects the poster and watch link, even before hydration.
  // Once selected, neither the video nor its aspect ratio changes on rotation.
  const format = !playing && hasPortrait ? "responsive" : hasPortrait && playing === portrait ? "portrait" : "wide";

  function play(video: StageLabVideoAsset) {
    interacted.current = true;
    setPlaying(video);
    trackEvent(pageId === "stagelab_start" ? "stagelab_start_video_play_clicked" : "stagelab_demo_video_play", {
      ...eventContext(detectStageLabPlatform(navigator.userAgent), locale, pageId),
      video_id: video.youtubeId,
    });
  }

  useLayoutEffect(() => {
    if (!interacted.current) return;
    const target = showingWalkthrough ? switchButton : playing ? iframe : posterButton;
    target.current?.focus({ preventScroll: true });
    // Rotation can move the entire section as the hero changes from one to two columns.
    function centerFrame() {
      if (!document.fullscreenElement) frame.current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
    centerFrame();
    if (!playing) return;
    const orientation = window.matchMedia("(orientation: portrait)");
    orientation.addEventListener("change", centerFrame);
    return () => orientation.removeEventListener("change", centerFrame);
  }, [playing, showingWalkthrough]);

  return (
    <div className="stagelab-video" data-format={format}>
      <div className="stagelab-video-frame" ref={frame}>
        {playing ? (
          <iframe
            key={playing.youtubeId}
            ref={iframe}
            title={showingWalkthrough ? walkthrough.title : trailerTitle}
            src={`https://www.youtube-nocookie.com/embed/${playing.youtubeId}?autoplay=1&playsinline=1`}
            style={{ backgroundImage: `url("${playing.poster}")` }}
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        ) : (
          <button
            ref={posterButton}
            type="button"
            className="stagelab-video-play"
            onClick={() => play(selectStageLabTrailer(window.matchMedia(STAGELAB_PORTRAIT_QUERY).matches))}
          >
            <picture>
              {hasPortrait && <source media={STAGELAB_PORTRAIT_QUERY} srcSet={portrait.poster} />}
              <Image src={wide.poster} alt="" fill loading="lazy" />
            </picture>
            <span className="stagelab-video-label">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                <path d="M3 1.8a1 1 0 0 1 1.5-.86l10 6.2a1 1 0 0 1 0 1.72l-10 6.2A1 1 0 0 1 3 14.2Z" />
              </svg>
              {playLabel}
            </span>
          </button>
        )}
      </div>
      <div className="stagelab-video-actions">
        {walkthrough && (
          <button
            ref={switchButton}
            type="button"
            onClick={() => showingWalkthrough ? setPlaying(null) : play(walkthrough.video)}
          >
            {showingWalkthrough ? walkthrough.back : walkthrough.label}
          </button>
        )}
        <a className="stagelab-video-watch" href={stageLabWatchUrl(playing ?? wide)} target="_blank" rel="noopener noreferrer">
          {watchLabel}
        </a>
        {format === "responsive" && (
          <a className="stagelab-video-watch-portrait" href={stageLabWatchUrl(portrait)} target="_blank" rel="noopener noreferrer">
            {watchLabel}
          </a>
        )}
      </div>
    </div>
  );
}
