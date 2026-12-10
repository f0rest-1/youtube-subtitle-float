(() => {
  const REQUEST = "yt-subtitle-window:request";
  const REPLY = "yt-subtitle-window:reply";
  const OBSERVED = "yt-subtitle-window:caption-request";
  const observed = new Map();
  const requested = new Set();
  const fetchCaption = window.fetch.bind(window);
  let resumeRequestsAt = 0;

  function captionUrl(raw) {
    try {
      const url = new URL(raw, location.origin);
      if (url.origin === location.origin && url.pathname === "/api/timedtext") return url;
    } catch {}
    return null;
  }

  function rememberEntries(entries, announce = true) {
    for (const entry of entries) {
      const url = captionUrl(entry.name);
      if (!url?.searchParams.has("v") || !url.searchParams.has("lang") || requested.has(url.href)) continue;
      if (entry.responseStatus === 429) resumeRequestsAt = Date.now() + 60000;
      const key = ["v", "lang", "kind", "name", "tlang"]
        .map((param) => url.searchParams.get(param)).join("|");
      if (observed.get(key)?.href === url.href) continue;
      observed.delete(key);
      observed.set(key, url);
      if (observed.size > 40) observed.delete(observed.keys().next().value);
      if (announce && url.searchParams.get("v") === currentId()) {
        document.dispatchEvent(new Event(OBSERVED));
      }
    }
  }

  function currentId() {
    return location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null;
  }

  function playerState(id) {
    const player = document.getElementById("movie_player");
    const active = player?.getVideoData?.();
    const response = [
      () => player?.getPlayerResponse?.(),
      () => document.querySelector("ytd-watch-flexy")?.playerData,
      () => window.ytInitialPlayerResponse,
    ].map((read) => {
      try { return read(); } catch { return undefined; }
    }).find((data) => data?.videoDetails?.videoId === id);

    const captions = response?.captions?.playerCaptionsTracklistRenderer;
    const seen = [...observed.values()].filter((url) => url.searchParams.get("v") === id);
    const tracks = (captions?.captionTracks ?? []).flatMap((track) => {
      const url = captionUrl(track.baseUrl);
      return url && url.searchParams.get("v") === id ? [{
        url,
        lang: track.languageCode,
        auto: track.kind === "asr",
        translatable: track.isTranslatable !== false,
      }] : [];
    });
    const language = (url) => url.searchParams.get("tlang") || url.searchParams.get("lang");
    const belongsTo = (code, target) => code?.toLowerCase().split("-")[0] === target;
    function urlsFor(target) {
      const targetCode = target === "zh" ? "zh-Hans" : "en";
      const native = tracks.filter((track) => belongsTo(track.lang, target))
        .sort((left, right) => Number(left.auto) - Number(right.auto) ||
          Number(isSimplified(right.lang)) - Number(isSimplified(left.lang)));
      const latest = [...seen].reverse();
      const candidates = [
        latest.find((url) => !url.searchParams.has("tlang") && belongsTo(language(url), target)),
        native[0]?.url,
        latest.find((url) => url.searchParams.has("tlang") && belongsTo(language(url), target)),
      ];
      const source = latest.find((url) => !url.searchParams.has("tlang") &&
        !belongsTo(language(url), target) &&
        !tracks.some((track) => !track.translatable && track.lang === language(url)));
      if (source) {
        const translated = new URL(source.href);
        translated.searchParams.set("tlang", targetCode);
        candidates.push(translated);
      }
      return [...new Set(candidates.filter(Boolean).map((url) => url.href))];
    }

    function isSimplified(code) {
      return /^zh-(cn|hans|sg)$/i.test(code);
    }
    let currentTrack;
    try { currentTrack = player?.getOption?.("captions", "track"); } catch {}
    const displayedLanguage = active?.video_id && active.video_id !== id ? "" :
      currentTrack?.translationLanguage?.languageCode || currentTrack?.languageCode || "";
    return {
      id,
      title: response?.videoDetails?.title || "",
      displayedLanguage,
      subtitlesKnown: Boolean(response?.videoDetails && !response.videoDetails.isLiveContent),
      isLive: Boolean(response?.videoDetails?.isLiveContent),
      hasSubtitles: Boolean(tracks.length || seen.length),
      sawPlayerRequest: seen.length > 0,
      urls: { zh: urlsFor("zh"), en: urlsFor("en") },
    };
  }

  const observer = new PerformanceObserver((list) => rememberEntries(list.getEntries()));
  observer.observe({ type: "resource", buffered: true });

  document.addEventListener(REQUEST, async (event) => {
    let request;
    try { request = JSON.parse(event.detail); } catch { return; }
    if (!request?.nonce || request.videoId !== currentId()) return;
    const reply = (result) => document.dispatchEvent(new CustomEvent(REPLY, {
      detail: JSON.stringify({ nonce: request.nonce, result }),
    }));
    if (request.type === "state") {
      reply(playerState(request.videoId));
      return;
    }
    if (request.type !== "track" || !["zh", "en"].includes(request.language)) return;

    // Only fetch a caption URL supplied by the current YouTube player or derived
    // from one for YouTube's own caption translation.
    if (!playerState(request.videoId).urls[request.language].includes(request.url)) {
      reply(null);
      return;
    }
    if (Date.now() < resumeRequestsAt) {
      reply({ status: 429, body: "" });
      return;
    }
    try {
      requested.add(request.url);
      if (requested.size > 80) requested.delete(requested.values().next().value);
      const response = await fetchCaption(request.url, {
        credentials: "same-origin",
        signal: AbortSignal.timeout(4500),
      });
      if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");
        const wait = Number(retryAfter) * 1000 || Date.parse(retryAfter) - Date.now() || 0;
        resumeRequestsAt = Date.now() + Math.max(60000, wait);
      }
      reply({
        status: response.status,
        body: response.ok && !response.redirected ? await response.text() : "",
      });
    } catch {
      reply(null);
    }
  });
})();
