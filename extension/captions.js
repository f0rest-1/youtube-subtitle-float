(() => {
  const normalize = (text) => text.replace(/[\u200B\u200E\u200F\uFEFF]/g, "")
    .replace(/\s+/g, " ").trim();

  function parse(payload) {
    if (!payload?.trim()) return [];
    const source = payload.trimStart();
    let cues;
    if (source.startsWith("{")) {
      try {
        const data = JSON.parse(source);
        if (Array.isArray(data.body)) {
          cues = data.body.filter((cue) => Number.isFinite(cue?.from) &&
            Number.isFinite(cue.to) && cue.to > cue.from && typeof cue.content === "string")
            .map((cue) => ({ start: cue.from, duration: cue.to - cue.from, text: cue.content }));
        } else {
          cues = (data.events ?? []).filter((event) => event.segs?.length).map((event) => ({
            start: Number(event.tStartMs) / 1000,
            duration: Number(event.dDurationMs) / 1000,
            text: event.segs.map((segment) => segment.utf8 ?? "").join(""),
            append: Boolean(event.aAppend),
          }));
        }
      } catch {
        return [];
      }
    } else if (source.startsWith("<")) {
      const xml = new DOMParser().parseFromString(source, "text/xml");
      if (!["transcript", "timedtext"].includes(xml.documentElement.tagName)) return [];
      cues = [...xml.querySelectorAll("transcript > text, timedtext body p")].map((element) => {
        const oldFormat = element.tagName === "text";
        const scale = oldFormat ? 1 : 1000;
        const copy = element.cloneNode(true);
        copy.querySelectorAll("br").forEach((br) => br.replaceWith(" "));
        return {
          start: Number(element.getAttribute(oldFormat ? "start" : "t")) / scale,
          duration: Number(element.getAttribute(oldFormat ? "dur" : "d")) / scale,
          text: copy.textContent,
        };
      });
    } else {
      return [];
    }

    const ordered = cues.filter((cue) => Number.isFinite(cue.start) && cue.start >= 0)
      .map((cue) => ({ ...cue, text: normalize(cue.text) }))
      .filter((cue) => cue.text)
      .sort((left, right) => left.start - right.start);
    let maxEnd = 0;
    return ordered.map((cue, index) => {
      const nextStart = ordered[index + 1]?.start;
      const duration = cue.duration > 0 ? cue.duration :
        Math.min(4, Math.max(0.15, (nextStart ?? cue.start + 4) - cue.start));
      const end = cue.start + duration;
      maxEnd = Math.max(maxEnd, end);
      const previous = ordered[index - 1];
      if (cue.append && previous && cue.start <= previous.end + 0.05) {
        cue.text = normalize(`${previous.text} ${cue.text}`);
      }
      cue.end = end;
      return { start: cue.start, end, maxEnd, text: cue.text };
    });
  }

  function at(cues, time) {
    let first = 0;
    let last = cues.length;
    while (first < last) {
      const middle = (first + last) >>> 1;
      if (cues[middle].start <= time) first = middle + 1;
      else last = middle;
    }
    for (let index = first - 1; index >= 0 && cues[index].maxEnd > time; index -= 1) {
      if (cues[index].end > time) return cues[index].text;
    }
    return "";
  }

  function languageOf(text, playerLanguage) {
    const code = playerLanguage?.toLowerCase().split("-")[0];
    if (code) return code;
    if (/\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return "zh";
    if (/^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]+$/u.test(text) && /[a-z]/i.test(text)) return "en";
    return "";
  }

  function fromOverlay(root) {
    const captions = { zh: "", en: "" };
    for (const line of root.querySelectorAll(".imt-captions-text :is(.source-cue, .target-cue)")) {
      if (line.matches(".imt-translation-style-mask:not(.imt-learning-revealed)") ||
        !line.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const text = normalize(line.innerText);
      const language = languageOf(text, line.lang);
      if ((language === "zh" || language === "en") && !captions[language]) {
        captions[language] = text;
      }
    }
    return captions;
  }

  function fromTextTrack(track) {
    const lines = { zh: new Set(), en: new Set() };
    for (const cue of track.activeCues ?? []) {
      const text = cue.getCueAsHTML?.().textContent ?? cue.text ?? "";
      for (const part of text.split(/\r?\n/)) {
        const line = normalize(part);
        if (!line) continue;
        const language = languageOf(line) || languageOf(line, track.language);
        if (language === "zh" || language === "en") lines[language].add(line);
      }
    }
    return { zh: [...lines.zh].join(" "), en: [...lines.en].join(" ") };
  }

  globalThis.floatingSubtitles = { parse, at, normalize, languageOf, fromOverlay, fromTextTrack };
})();
