(() => {
  const captions = globalThis.floatingSubtitles;
  const ui = globalThis.floatingSubtitleWindow;
  const site = globalThis.floatingSubtitleSite;
  const videoId = site.videoId;
  const preferences = { mode: "both", size: 24 };
  const languages = ["zh", "en"];
  const mediaEvents = ["timeupdate", "seeked", "seeking", "play", "pause", "ended", "loadedmetadata"];
  const requests = new Map();
  let session;
  let opening = false;
  const launcher = ui.launchButton(toggleWindow);

  function request(type, id, extra = {}) {
    return new Promise((resolve) => {
      const nonce = crypto.randomUUID();
      const timeout = setTimeout(() => {
        requests.delete(nonce);
        resolve(null);
      }, type === "state" ? site.stateTimeout : 5200);
      requests.set(nonce, (result) => {
        clearTimeout(timeout);
        resolve(result);
      });
      document.dispatchEvent(new CustomEvent("yt-subtitle-window:request", {
        detail: JSON.stringify({ type, nonce, videoId: id, ...extra }),
      }));
    });
  }

  document.addEventListener("yt-subtitle-window:reply", (event) => {
    let message;
    try { message = JSON.parse(event.detail); } catch { return; }
    const resolve = requests.get(message?.nonce);
    if (!resolve) return;
    requests.delete(message.nonce);
    resolve(message.result);
  });

  async function toggleWindow() {
    if (session) {
      session.pip.close();
      return;
    }
    if (opening || !videoId()) return;
    launcher.message("");
    if (!window.documentPictureInPicture) {
      launcher.message("当前浏览器无法打开字幕浮窗，请使用最新版桌面 Chrome 或 Edge。");
      return;
    }

    opening = true;
    let pip;
    try {
      // Request the window directly from the user's click to retain browser activation.
      pip = await window.documentPictureInPicture.requestWindow({ width: 590, height: 195 });
      const current = { pip, id: null, video: null, tracks: null, timer: null, opacity: 100, desiredOpacity: 100, compact: false };
      current.view = ui.view(pip, preferences, {
        mode: (mode) => { preferences.mode = mode; render(current); },
        font: (change) => {
          preferences.size = Math.max(14, Math.min(48, preferences.size + change));
          current.view.font(preferences.size);
        },
        playback: () => {
          const video = current.video;
          if (!video) return;
          if (video.paused) video.play()?.catch(() => {});
          else video.pause();
        },
        translate: () => enableTranslator(current),
        opacity: (change) => changeOpacity(current, change),
        compact: (enabled) => setCompact(current, enabled ?? !current.compact),
        drag: () => dragWindow(current),
      });
      session = current;
      launcher.active(true);
      current.view.font(preferences.size);
      pip.addEventListener("pagehide", () => closeSession(current), { once: true });
      pip.addEventListener("resize", () => {
        if (current.compact) setCompact(current, true);
      });
      current.timer = setInterval(() => sync(current), 650);
      sync(current);
    } catch {
      if (session && session.pip === pip) closeSession(session);
      pip?.close();
      launcher.message("浮窗打开失败。请退出视频全屏，然后再点一次「字幕浮窗」。");
    } finally {
      opening = false;
    }
  }

  function sendWindowChange(current, params) {
    return chrome.runtime.sendMessage({
      title: document.title.slice(0, 511),
      width: current.pip.outerWidth,
      height: current.pip.outerHeight,
      ...params,
    }).catch(() => ({ ok: false, error: "host" }));
  }

  async function dragWindow(current) {
    if (session !== current || !current.compact || current.pip.closed || current.dragging) return;
    current.dragging = true;
    try {
      await sendWindowChange(current, { type: "subtitle-window-drag" });
    } finally {
      current.dragging = false;
    }
  }

  async function setCompact(current, enabled) {
    if (session !== current || current.pip.closed || current.updatingCompact) return;
    current.updatingCompact = true;
    try {
      const result = await sendWindowChange(current, {
        type: "subtitle-window-compact",
        compact: enabled,
        innerWidth: current.pip.innerWidth,
        innerHeight: current.pip.innerHeight,
      });
      if (session !== current || current.pip.closed) return;
      if (!result?.ok) {
        current.view.opacity(current.opacity, result?.error === "setup"
          ? "请先运行「字幕浮窗透明度设置.exe」。" : "暂时无法切换简洁模式。");
        return;
      }
      const changed = current.compact !== enabled;
      current.compact = enabled;
      current.view.compact(enabled);
      current.view.opacity(current.opacity, "");
      if (changed && enabled && current.desiredOpacity === 100) changeOpacity(current, -20);
    } finally {
      current.updatingCompact = false;
    }
  }

  async function changeOpacity(current, change) {
    if (session !== current || current.pip.closed) return;
    current.desiredOpacity = change === 0 ? 100 :
      Math.min(100, Math.max(35, current.desiredOpacity + change));
    if (current.updatingOpacity) return;
    current.updatingOpacity = true;
    try {
      while (session === current && !current.pip.closed && current.opacity !== current.desiredOpacity) {
        const opacity = current.desiredOpacity;
        const result = await sendWindowChange(current, { type: "subtitle-window-opacity", opacity });
        if (session !== current || current.pip.closed) return;
        if (!result?.ok) {
          current.desiredOpacity = current.opacity;
          current.view.opacity(current.opacity, result?.error === "setup"
            ? "请先运行「字幕浮窗透明度设置.exe」。"
            : result?.error === "window" ? "请点一下字幕浮窗，再调节透明度。" : "透明度暂时无法调节。");
          return;
        }
        current.opacity = opacity;
        current.view.opacity(opacity, "");
      }
    } finally {
      current.updatingOpacity = false;
    }
  }

  function bindVideo(current, video) {
    if (current.video === video) return;
    if (current.video) {
      mediaEvents.forEach((event) => current.video.removeEventListener(event, current.onMedia));
    }
    current.video = video;
    current.bilingualTrack = null;
    if (video) {
      current.onMedia = () => render(current);
      mediaEvents.forEach((event) => video.addEventListener(event, current.onMedia));
    }
  }

  function closeSession(current) {
    if (session !== current) return;
    session = null;
    clearInterval(current.timer);
    bindVideo(current, null);
    current.overlayObserver?.disconnect();
    current.tracks?.translator?.destroy();
    launcher.active(false);
  }

  function bindOverlay(current, root) {
    if (current.overlay === root) return;
    current.overlayObserver?.disconnect();
    current.overlay = root;
    if (!root) return;
    current.overlayObserver = new MutationObserver(() => render(current));
    current.overlayObserver.observe(root, {
      childList: true, subtree: true, characterData: true,
      attributeFilter: ["class", "hidden", "style", "lang"],
    });
  }

  function mirroredCaptions(current) {
    if (current.overlay) return captions.fromOverlay(current.overlay);
    for (const track of site.captionTracks?.(current.video) ?? []) {
      const lines = captions.fromTextTrack(track);
      if (track === current.bilingualTrack || /^(Immersive Translate|沉浸式翻译)$/i.test(track.label) ||
        (lines.zh && lines.en)) {
        current.bilingualTrack = track;
        return lines;
      }
    }
    return null;
  }

  function newTracks() {
    return {
      metadata: null,
      cues: { zh: [], en: [] },
      attempted: { zh: new Set(), en: new Set() },
      busy: { zh: false, en: false },
      ready: false,
      probing: false,
      lastProbe: -Infinity,
      started: performance.now(),
      retryAt: 0,
      ccButton: null,
      translator: null,
      translationPair: "",
      translationStatus: "",
      translating: false,
      translations: new Map(),
      availability: new Map(),
    };
  }

  function sync(current, force = false) {
    if (session !== current || current.pip.closed) return;
    const id = videoId();
    if (current.id !== id || !current.tracks) {
      current.tracks?.translator?.destroy();
      current.id = id;
      current.tracks = newTracks();
      current.bilingualTrack = null;
    }
    const player = id ? site.player() : null;
    current.player = player;
    const element = player?.querySelector(site.videoSelector);
    const media = element?.shadowRoot?.querySelector("video") ?? element;
    bindVideo(current, typeof media?.play === "function" ? media : null);
    bindOverlay(current, id ? site.captionOverlay?.() ?? null : null);
    const mirrored = mirroredCaptions(current);
    const trackState = current.tracks;
    const cc = site.captionButton ? player?.querySelector(site.captionButton) : null;
    const ad = site.ad(player);
    if (cc && current.video && !mirrored && !ad && trackState.ccButton !== cc && !cc.disabled &&
      cc.getAttribute("aria-disabled") !== "true" && cc.getAttribute("aria-pressed") === "false") {
      trackState.ccButton = cc;
      cc.click();
    }
    if (id && !mirrored && !trackState.probing &&
      (force || performance.now() - trackState.lastProbe >= 2400)) {
      probe(current, id, trackState);
    }
    render(current);
  }

  function isCurrent(current, id, trackState) {
    return session === current && videoId() === id && current.tracks === trackState;
  }

  async function probe(current, id, trackState) {
    trackState.probing = true;
    trackState.lastProbe = performance.now();
    try {
      const metadata = await request("state", id);
      if (!metadata || metadata.id !== id || !isCurrent(current, id, trackState)) return;
      trackState.metadata = metadata;
      // Give the player's own CC request time to complete before loading extra tracks.
      if (!metadata.sawPlayerRequest && performance.now() - trackState.started < 1300) return;
      const load = (language) => loadTrack(current, id, trackState, language, metadata.urls[language]);
      // Live captions can grow or be delivered a few words at a time. Follow
      // the player display for those instead of caching an incomplete track.
      if (!metadata.isLive) await Promise.all(languages.map(load));
      trackState.ready = true;
    } finally {
      trackState.probing = false;
      if (isCurrent(current, id, trackState)) render(current);
    }
  }

  async function loadTrack(current, id, trackState, language, urls) {
    if (trackState.cues[language].length || trackState.busy[language] ||
      performance.now() < trackState.retryAt) return;
    const attempted = trackState.attempted[language];
    const pending = urls.filter((url) => !attempted.has(url));
    if (!pending.length) return;
    trackState.busy[language] = true;
    try {
      for (const url of pending) {
        if (!isCurrent(current, id, trackState) || performance.now() < trackState.retryAt ||
          site.captionOverlay?.() || mirroredCaptions(current)) return;
        const result = await request("track", id, { url, language });
        if (!isCurrent(current, id, trackState)) return;
        if (result?.status === 429) {
          trackState.retryAt = performance.now() + 60000;
          return;
        }
        attempted.add(url);
        const cues = captions.parse(result?.body);
        if (cues.length) {
          trackState.cues[language] = cues;
          render(current);
          return;
        }
      }
    } finally {
      trackState.busy[language] = false;
    }
  }

  function displayedCaption(current) {
    const dom = [...(current.player?.querySelectorAll(site.captionSelector) ?? [])];
    if (dom.length) {
      const text = captions.normalize(dom.map((node) => node.textContent).join(" "));
      if (text) {
        return { text, language: captions.languageOf(text, current.tracks.metadata?.displayedLanguage) };
      }
    }
    for (const track of current.video?.textTracks ?? []) {
      const text = captions.normalize([...(track.activeCues ?? [])].map((cue) => cue.text).join(" "));
      if (text) return { text, language: captions.languageOf(text, track.language) };
    }
    return { text: "", language: "" };
  }

  function translationPair(trackState, text) {
    const modes = preferences.mode === "both" ? languages : [preferences.mode];
    if (text.en && !text.zh && !trackState.cues.zh.length && modes.includes("zh")) return "en|zh";
    if (text.zh && !text.en && !trackState.cues.en.length && modes.includes("en")) return "zh|en";
    return "";
  }

  function translatorOptions(pair) {
    const [sourceLanguage, targetLanguage] = pair.split("|");
    return { sourceLanguage, targetLanguage };
  }

  function checkTranslation(current, trackState, pair) {
    if (!pair || !window.Translator || trackState.availability.has(pair)) return;
    trackState.availability.set(pair, "checking");
    window.Translator.availability(translatorOptions(pair))
      .then((value) => trackState.availability.set(pair, value))
      .catch(() => trackState.availability.set(pair, "unavailable"))
      .finally(() => render(current));
  }

  async function enableTranslator(current) {
    const trackState = current.tracks;
    const pair = trackState.offeredPair;
    if (!pair || trackState.translationStatus || !window.Translator) return;
    const id = current.id;
    trackState.translationStatus = "正在准备浏览器翻译…";
    render(current);
    try {
      const translator = await window.Translator.create(translatorOptions(pair));
      if (!isCurrent(current, id, trackState)) {
        translator.destroy();
        return;
      }
      trackState.translator?.destroy();
      trackState.translator = translator;
      trackState.translationPair = pair;
      trackState.translations.clear();
    } catch {
      trackState.availability.set(pair, "unavailable");
      trackState.translationError = "浏览器翻译暂不可用";
    } finally {
      trackState.translationStatus = "";
      if (isCurrent(current, id, trackState)) render(current);
    }
  }

  function translatedCaption(current, trackState, source) {
    const cache = trackState.translations;
    if (cache.has(source)) return cache.get(source);
    if (trackState.translating) return "";
    trackState.translating = true;
    const translator = trackState.translator;
    translator.translate(source).then((text) => {
      if (translator !== trackState.translator) return;
      cache.set(source, captions.normalize(text));
      if (cache.size > 200) cache.delete(cache.keys().next().value);
    }).catch(() => {
      if (translator === trackState.translator) {
        cache.set(source, "");
        if (cache.size > 200) cache.delete(cache.keys().next().value);
      }
    }).finally(() => {
      trackState.translating = false;
      if (isCurrent(current, current.id, trackState)) render(current);
    });
    return "";
  }

  function render(current) {
    if (session !== current || current.pip.closed || !current.tracks) return;
    const trackState = current.tracks;
    const hasVideo = Boolean(current.video);
    const ad = site.ad(current.player);
    const mirrored = hasVideo && !ad ? mirroredCaptions(current) : null;
    const text = mirrored ?? { zh: "", en: "" };
    let status = "";
    let hint = "当前没有字幕";
    let offerTranslation = false;
    trackState.offeredPair = "";

    if (!hasVideo) {
      hint = current.id ? "正在连接视频…" : `打开一个${site.name}视频后，字幕会自动跟随。`;
    } else if (ad) {
      hint = "广告播放结束后会继续显示字幕。";
    } else {
      const displayed = mirrored ? { text: "", language: "" } : displayedCaption(current);
      if (!mirrored) {
        for (const language of languages) text[language] = captions.at(trackState.cues[language], current.video.currentTime);
      }
      if (languages.includes(displayed.language) && !trackState.cues[displayed.language].length) {
        text[displayed.language] = displayed.text;
      }
      const pair = mirrored ? "" : translationPair(trackState, text);
      const nativeLoading = !mirrored && (trackState.busy.zh || trackState.busy.en ||
        (!trackState.ready && performance.now() - trackState.started < 4500));
      if (pair && trackState.translator && pair === trackState.translationPair) {
        const [source, target] = pair.split("|");
        text[target] = translatedCaption(current, trackState, text[source]);
        status = "浏览器翻译";
      } else if (pair && !nativeLoading) {
        checkTranslation(current, trackState, pair);
        offerTranslation = !trackState.translationStatus &&
          ["available", "downloadable", "downloading"].includes(trackState.availability.get(pair));
        if (offerTranslation) trackState.offeredPair = pair;
        status = pair.endsWith("|zh") ? "当前只有英文字幕" : "当前只有中文字幕";
      }

      if (mirrored) hint = "当前没有字幕";
      else if (nativeLoading) hint = `正在读取 ${site.name} 字幕…`;
      else if (trackState.metadata?.notice) {
        hint = trackState.metadata.notice;
      }
      else if (trackState.metadata?.subtitlesKnown && !trackState.metadata.hasSubtitles && !displayed.text) {
        hint = "这个视频没有可用字幕。";
      } else if (pair && preferences.mode !== "both" && !text[preferences.mode]) {
        hint = preferences.mode === "zh" ? "正在等待中文字幕" : "正在等待英文字幕";
      } else if (!trackState.cues.zh.length && !trackState.cues.en.length && !displayed.text) {
        hint = performance.now() < trackState.retryAt
          ? `${site.name} 暂时限制了字幕加载，请稍等。`
          : site.subtitleHelp;
      }
      if (displayed.text && !languages.includes(displayed.language) && !text.zh && !text.en && !nativeLoading) {
        hint = site.languageHelp;
      }
      if (!mirrored) status = trackState.translationStatus || trackState.translationError || status;
    }

    current.view.render({
      chinese: text.zh,
      english: text.en,
      hint,
      status: status || (current.video?.paused ? "已暂停" : ""),
      title: trackState.metadata?.title ?? "",
      mode: preferences.mode,
      paused: current.video?.paused ?? true,
      hasVideo,
      offerTranslation,
    });
  }

  let lastPage;
  function navigate() {
    lastPage = videoId();
    launcher.show(Boolean(lastPage));
    launcher.message("");
    if (session) sync(session, true);
  }
  document.addEventListener("yt-navigate-finish", navigate);
  window.addEventListener("popstate", navigate);
  document.addEventListener("yt-subtitle-window:caption-request", () => {
    if (session) sync(session, true);
  });
  navigate();
  if (site.videoDetails) {
    // Bilibili can change the selected part with history.replaceState.
    setInterval(() => { if (videoId() !== lastPage) navigate(); }, 900);
  }
})();
