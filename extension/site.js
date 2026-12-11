(() => {
  function bilibiliVideo() {
    const match = /^\/video\/(BV[0-9A-Za-z]+|av\d+)\/?$/.exec(location.pathname);
    if (!match) return null;
    const requestedPart = Number(new URLSearchParams(location.search).get("p"));
    const part = Number.isSafeInteger(requestedPart) && requestedPart > 0 ? requestedPart : 1;
    return { video: match[1], part, key: `${match[1]}:${part}` };
  }

  const bilibili = {
    name: "B 站",
    videoId: () => bilibiliVideo()?.key ?? null,
    videoDetails: bilibiliVideo,
    player: () => document.querySelector("#bilibili-player, #bofqi, .bpx-player-container"),
    videoSelector: "video, bwp-video",
    captionSelector: ".bpx-player-subtitle-panel-text, .bilibili-player-video-subtitle-item",
    ad: () => false,
    stateTimeout: 8500,
    subtitleHelp: "等待字幕。可以在 B 站播放器下方打开字幕。",
    languageHelp: "请在 B 站字幕设置中选择中文或英文。",
  };

  const youtube = {
    name: "YouTube",
    videoId: () => location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null,
    player: () => document.getElementById("movie_player"),
    videoSelector: "video.html5-main-video, video",
    captionSelector: ".ytp-caption-segment",
    captionButton: ".ytp-subtitles-button",
    captionOverlay: () => document.getElementById("immersive-translate-caption-window")?.shadowRoot ?? null,
    captionTracks: (video) => [...(video?.textTracks ?? [])]
      .filter((track) => track.mode === "showing" && ["subtitles", "captions"].includes(track.kind)),
    ad: (player) => player?.classList.contains("ad-showing") || player?.classList.contains("ad-interrupting"),
    stateTimeout: 500,
    subtitleHelp: "等待字幕。可以在播放器中打开 CC。",
    languageHelp: "请在 YouTube 字幕设置中选择中文、英文或自动翻译。",
  };
  globalThis.floatingSubtitleSite = location.hostname === "www.bilibili.com" ? bilibili : youtube;
})();
