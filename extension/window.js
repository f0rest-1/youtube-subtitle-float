(() => {
  const launcherStyle = `
    :host {
      all: initial;
      position: fixed;
      right: 22px;
      bottom: 76px;
      z-index: 2147480000;
    }
    :host([hidden]) { display: none; }
    button {
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid #3d4b55;
      border-radius: 40px;
      padding: 9px 14px;
      background: #142029;
      color: #f3f7f8;
      box-shadow: 0 4px 20px #0005;
      font: 600 13px/1.3 "Segoe UI", "Microsoft YaHei", sans-serif;
      cursor: pointer;
    }
    button:hover { background: #263844; }
    button:focus-visible { outline: 2px solid #9be1ca; outline-offset: 3px; }
    .mark {
      display: inline-grid;
      place-items: center;
      width: 21px;
      height: 17px;
      border: 1px solid #9be1ca;
      border-radius: 4px;
      color: #9be1ca;
      font: 700 9px/1 "Segoe UI", sans-serif;
    }
    p {
      position: absolute;
      box-sizing: border-box;
      right: 0;
      bottom: calc(100% + 7px);
      width: 260px;
      margin: 0;
      padding: 10px 12px;
      border-radius: 8px;
      background: #142029;
      color: #f3f7f8;
      font: 13px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif;
    }
  `;

  const windowStyle = `
    :root {
      color-scheme: dark;
      --subtitle-size: 24px;
      font: 13px/1.4 "Segoe UI", "Microsoft YaHei", sans-serif;
      color: #ebf1f4;
      background: #10191f;
    }
    * { box-sizing: border-box; }
    body { margin: 0; height: 100dvh; display: flex; flex-direction: column; overflow: hidden; }
    button, select {
      min-height: 26px;
      padding: 2px 7px;
      border: 1px solid #3b4c57;
      border-radius: 5px;
      background: #1a2a33;
      color: inherit;
      font: inherit;
      white-space: nowrap;
      cursor: pointer;
    }
    button:hover, select:hover { background: #283d48; }
    button:focus-visible, select:focus-visible { outline: 2px solid #a6e5cf; outline-offset: 2px; }
    button:disabled { cursor: default; opacity: 0.65; }
    header {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 4px 10px;
      padding: 6px 10px;
      border-bottom: 1px solid #2b3a42;
    }
    .title { font-weight: 650; color: #a6e5cf; white-space: nowrap; }
    .controls { display: flex; gap: 4px; align-items: center; }
    #lines {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
      justify-content: safe center;
      gap: 5px;
      padding: 8px 15px;
      overflow-y: auto;
      text-align: center;
      scrollbar-width: thin;
    }
    .line { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    #zh { color: #f0f5f7; font-size: var(--subtitle-size); font-weight: 650; line-height: 1.32; }
    #en { color: #bdcbd3; font-size: calc(var(--subtitle-size) * .76); line-height: 1.32; }
    body[data-mode="en"] #en { color: #f0f5f7; font-size: var(--subtitle-size); }
    #hint { color: #a5b6bf; font-size: 14px; margin: 0; }
    footer {
      flex: none;
      min-height: 24px;
      padding: 3px 10px;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 2px 8px;
      color: #acbdc6;
      border-top: 1px solid #27363f;
      font-size: 11px;
    }
    footer button { min-height: 20px; font-size: 11px; padding: 0 5px; }
    [hidden] { display: none !important; }
  `;
  const newSheet = (realm, css) => {
    const sheet = new realm.CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet;
  };
  const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };

  function launchButton(open) {
    const host = document.createElement("div");
    host.id = "yt-floating-subtitle-launcher";
    host.hidden = true;
    const root = host.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [newSheet(window, launcherStyle)];
    const button = document.createElement("button");
    const mark = document.createElement("span");
    mark.className = "mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = "CC";
    const label = document.createElement("span");
    label.textContent = "字幕浮窗";
    const message = document.createElement("p");
    message.setAttribute("role", "status");
    message.hidden = true;
    button.append(mark, label);
    button.addEventListener("click", open);
    root.append(button, message);
    document.body.append(host);
    return {
      show: (visible) => { host.hidden = !visible; },
      active: (active) => { label.textContent = active ? "关闭字幕浮窗" : "字幕浮窗"; },
      message: (text) => { message.textContent = text; message.hidden = !text; },
    };
  }

  function view(pip, preferences, actions) {
    const doc = pip.document;
    doc.documentElement.lang = "zh-CN";
    doc.title = "字幕浮窗";
    doc.adoptedStyleSheets = [newSheet(pip, windowStyle)];
    function create(tag, text = "", attributes = {}) {
      const element = doc.createElement(tag);
      element.textContent = text;
      for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
      return element;
    }
    function button(text, title, click) {
      const element = create("button", text, { type: "button", title, "aria-label": title });
      element.addEventListener("click", click);
      return element;
    }

    const header = create("header");
    const version = chrome.runtime.getManifest().version;
    const title = create("span", `字幕浮窗 v${version}`, { class: "title" });
    const controls = create("div", "", { class: "controls" });
    const mode = create("select", "", { "aria-label": "字幕语言", title: "字幕语言" });
    for (const [value, label] of [["both", "中英双语"], ["zh", "仅中文"], ["en", "仅英文"]]) {
      mode.append(create("option", label, { value }));
    }
    mode.value = preferences.mode;
    mode.addEventListener("change", () => actions.mode(mode.value));

    const playback = button("暂停", "播放或暂停视频", actions.playback);
    controls.append(mode, button("A−", "缩小字幕", () => actions.font(-2)),
      button("A+", "放大字幕", () => actions.font(2)), playback);
    header.append(title, controls);
    const lines = create("main", "", { id: "lines", "aria-label": "当前字幕" });
    const zh = create("p", "", { id: "zh", class: "line", lang: "zh" });
    const en = create("p", "", { id: "en", class: "line", lang: "en" });
    const hint = create("p", "正在连接字幕…", { id: "hint" });
    lines.append(zh, en, hint);
    const footer = create("footer");
    const status = create("span", "", { role: "status" });
    const translate = button("启用浏览器翻译", "启用浏览器翻译", actions.translate);
    translate.hidden = true;
    footer.append(status, translate);
    doc.body.append(header, lines, footer);

    return {
      font: (size) => { doc.documentElement.style.setProperty("--subtitle-size", `${size}px`); },
      render(state) {
        doc.body.dataset.mode = state.mode;
        const showChinese = state.chinese && state.mode !== "en";
        const showEnglish = state.english && state.mode !== "zh";
        zh.hidden = !showChinese;
        en.hidden = !showEnglish;
        hint.hidden = Boolean(showChinese || showEnglish);
        setText(zh, showChinese ? state.chinese : "");
        setText(en, showEnglish ? state.english : "");
        setText(hint, state.hint);
        setText(status, state.status);
        setText(playback, state.paused ? "播放" : "暂停");
        playback.disabled = !state.hasVideo;
        translate.hidden = !state.offerTranslation;
        title.title = state.title;
      },
    };
  }

  globalThis.floatingSubtitleWindow = { launchButton, view };
})();
