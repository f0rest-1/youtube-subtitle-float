chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const compactRequest = message?.type === "subtitle-window-compact";
  const dragRequest = message?.type === "subtitle-window-drag";
  if ((!compactRequest && !dragRequest && message?.type !== "subtitle-window-opacity") || sender.frameId !== 0 ||
    !/^https:\/\/www\.(?:youtube\.com\/watch(?:\?|$)|bilibili\.com\/video\/)/.test(sender.url ?? "")) {
    return;
  }

  const { opacity, compact, title, width, height, innerWidth, innerHeight } = message;
  if (typeof title !== "string" || !title || title.length > 511 ||
    !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    respond({ ok: false });
    return;
  }

  const request = { title, width, height };
  if (dragRequest) {
    request.drag = true;
  } else if (compactRequest) {
    if (typeof compact !== "boolean" || !Number.isInteger(innerWidth) || !Number.isInteger(innerHeight) ||
      innerWidth < 1 || innerHeight < 1 || innerWidth > width || innerHeight > height) {
      respond({ ok: false });
      return;
    }
    Object.assign(request, { compact, innerWidth, innerHeight });
  } else {
    if (!Number.isInteger(opacity) || opacity < 35 || opacity > 100) {
      respond({ ok: false });
      return;
    }
    request.opacity = opacity;
  }

  chrome.runtime.sendNativeMessage("com.subtitle_float.opacity", request, (result) => {
    const error = chrome.runtime.lastError?.message;
    if (error) {
      respond({ ok: false, error: /not found|not registered|forbidden/i.test(error) ? "setup" : "host" });
      return;
    }
    respond(result ?? { ok: false, error: "host" });
  });
  return true;
});
