(() => {
  const { videoDetails } = globalThis.floatingSubtitleSite;
  const fetchFromPage = window.fetch.bind(window);
  const apiOrigin = "https://api.bilibili.com";
  const playerResponses = new Map();
  let current;

  function playerRequest(raw) {
    try {
      const url = new URL(raw, location.href);
      if (url.origin === apiOrigin && /^\/x\/player\/(wbi\/)?v2$/.test(url.pathname)) return url;
    } catch {}
    return null;
  }

  function rememberPlayerResponse(url, result) {
    const cid = url.searchParams.get("cid");
    if (!cid || result?.code !== 0 || !result.data?.subtitle) return;
    if (playerResponses.size >= 24) playerResponses.delete(playerResponses.keys().next().value);
    playerResponses.set(cid, result.data);
    document.dispatchEvent(new Event("yt-subtitle-window:caption-request"));
  }

  // Prefer the subtitle metadata that Bilibili has already returned to its own player.
  const xhrUrls = new WeakMap();
  XMLHttpRequest.prototype.open = new Proxy(XMLHttpRequest.prototype.open, {
    apply(open, xhr, args) {
      const result = Reflect.apply(open, xhr, args);
      const url = playerRequest(args[1]);
      if (url) xhrUrls.set(xhr, url);
      else xhrUrls.delete(xhr);
      return result;
    },
  });
  XMLHttpRequest.prototype.send = new Proxy(XMLHttpRequest.prototype.send, {
    apply(send, xhr, args) {
      const url = xhrUrls.get(xhr);
      if (url) xhr.addEventListener("load", () => {
        try {
          const body = xhr.responseType === "json" ? xhr.response : JSON.parse(xhr.responseText);
          rememberPlayerResponse(url, body);
        } catch {}
      }, { once: true });
      return Reflect.apply(send, xhr, args);
    },
  });
  window.fetch = new Proxy(window.fetch, {
    apply(fetch, context, args) {
      const promise = Reflect.apply(fetch, context, args);
      const url = playerRequest(args[0]?.url ?? args[0]);
      if (url) promise.then((response) => response.clone().json())
        .then((body) => rememberPlayerResponse(url, body)).catch(() => {});
      return promise;
    },
  });

  function subtitleUrl(raw) {
    if (typeof raw !== "string") return null;
    try {
      const url = new URL(raw, location.origin);
      if (!/^(https?:)$/.test(url.protocol) || url.username || url.password || url.port) return null;
      if (!/^(?:[a-z\d-]+\.)*hdslb\.com$/.test(url.hostname)) return null;
      if (!/^\/bfs\/(?:ai_)?subtitle\//.test(url.pathname)) return null;
      url.protocol = "https:";
      return url.href;
    } catch { return null; }
  }

  function languageTracks(data) {
    const subtitles = data?.subtitle?.subtitles;
    const tracks = (Array.isArray(subtitles) ? subtitles : []).flatMap((track) => {
      const url = subtitleUrl(track?.subtitle_url);
      if (!url || typeof track.lan !== "string") return [];
      const code = track.lan.toLowerCase();
      const language = code.replace(/^ai-/, "");
      return [{ url, language, automatic: code.startsWith("ai-") }];
    }).sort((a, b) => Number(a.automatic) - Number(b.automatic) ||
      Number(isSimplified(b.language)) - Number(isSimplified(a.language)));
    return Object.fromEntries(["zh", "en"].map((language) => [language,
      [...new Set(tracks.filter((track) => track.language.split("-")[0] === language)
        .map((track) => track.url))].slice(0, 2),
    ]));
  }

  function isSimplified(code) {
    return ["zh", "zh-cn", "zh-hans", "zh-sg"].includes(code);
  }

  async function api(path, parameters) {
    const url = new URL(path, apiOrigin);
    url.search = new URLSearchParams(parameters);
    try {
      const response = await fetchFromPage(url, {
        credentials: "include", signal: AbortSignal.timeout(3600),
      });
      return response.ok ? await response.json() : { code: -response.status };
    } catch { return null; }
  }

  async function resolvePage(details, record) {
    const isBvid = details.video.startsWith("BV");
    const params = isBvid ? { bvid: details.video } : { aid: details.video.slice(2) };
    const initial = window.__INITIAL_STATE__?.videoData;
    const matches = isBvid ? initial?.bvid === details.video : String(initial?.aid) === params.aid;
    let data = matches && Array.isArray(initial.pages) && initial.pages.length ? initial : null;
    if (!data) {
      const view = await api("/x/web-interface/view", params);
      if (view?.code !== 0) {
        record.player = view;
        return;
      }
      data = view.data;
    }
    const page = Array.isArray(data?.pages) &&
      data.pages.find((item) => Number(item?.page) === details.part);
    if (!page?.cid) return;
    record.cid = String(page.cid);
    record.title = data.title || document.title;
    if (playerResponses.has(record.cid)) return;
    const player = await api("/x/player/v2", { ...params, cid: record.cid });
    record.player = player;
  }

  async function metadata(details) {
    if (current?.key !== details.key) current = { key: details.key, retryAfter: 0 };
    const record = current;
    if (!record.pending && !playerResponses.has(record.cid) && record.player?.code !== 0 &&
      Date.now() >= record.retryAfter) {
      record.retryAfter = Date.now() + 30000;
      record.pending = resolvePage(details, record).finally(() => { record.pending = null; });
    }
    await record.pending;
    const native = playerResponses.get(record.cid);
    const data = native ?? record.player?.data;
    let notice = "";
    if (data?.need_login_subtitle || (!native && record.player?.code === -101)) {
      notice = "请先登录 B 站，再刷新视频页。";
    } else if ([-412, -429, -352].includes(record.player?.code) && !native) {
      notice = "B 站暂时限制了字幕加载，请稍等。";
    }
    return {
      id: details.key,
      title: record.title || document.title,
      sawPlayerRequest: true,
      subtitlesKnown: Boolean(data && !notice),
      hasSubtitles: Boolean(data?.subtitle?.subtitles?.length),
      notice,
      urls: languageTracks(data),
    };
  }

  document.addEventListener("yt-subtitle-window:request", async (event) => {
    let request;
    try { request = JSON.parse(event.detail); } catch { return; }
    const details = videoDetails();
    if (!details || !request?.nonce || request.videoId !== details.key) return;
    const reply = (result) => document.dispatchEvent(new CustomEvent("yt-subtitle-window:reply", {
      detail: JSON.stringify({ nonce: request.nonce, result }),
    }));
    const state = await metadata(details);
    if (videoDetails()?.key !== details.key) return;
    if (request.type === "state") return reply(state);
    if (request.type !== "track" || !["zh", "en"].includes(request.language) ||
      !state.urls[request.language].includes(request.url)) return reply(null);
    try {
      const response = await fetchFromPage(request.url, {
        credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4500),
      });
      reply({ status: response.status, body: response.ok ? await response.text() : "" });
    } catch { reply(null); }
  });
})();
