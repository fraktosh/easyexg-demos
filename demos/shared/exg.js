// Connects a demo page to exgsim, the EasyEXG bridge, or any server with the PiEEG-server protocol.
//
//   Exg.start({ mode: "eog", players: 2, sim: [...], onReady(players), onSample(player, uV, t, n) })
//
// Without a mode, every signal is accepted. sim may be a function that gets the mode of the source.
//
// Page options in the address bar:
//   ?ws=ws://localhost:1616     signal source; a comma list joins several boards, one per player
//   ?mains=60                   mains frequency for the notch filters (default 50)
//   ?simbar=0                   hide the simulator buttons
"use strict";
const Exg = (() => {
  const query = new URLSearchParams(location.search);
  const urls = (query.get("ws") || "ws://localhost:1616").split(",").map(s => s.trim()).filter(Boolean);
  const mains = Number(query.get("mains")) || 50;
  const NAMES = { ecg: "ECG (heart)", emg: "EMG (muscle)", eog: "EOG (eyes)", eeg: "EEG (brain)" };

  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  /** Number from the address bar, limited to a range. */
  function option(name, fallback, min = -Infinity, max = Infinity) {
    const value = query.has(name) ? Number(query.get(name)) : fallback;
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  }

  function start(config) {
    const status = el("div", { className: "exg-status", role: "status" });
    const bar = el("div", { className: "exg-sim", hidden: true });
    if (config.chrome !== false) document.body.append(el("footer", { className: "exg-foot" }, bar, status,
      el("span", { className: "exg-safety", textContent: "Not a medical device. With electrodes on a person, run everything on battery." })));
    const command = `exgsim${config.mode ? ` --mode ${config.mode}` : ""}${config.players > 1 ? ` --players ${config.players}` : ""}`;
    const sources = urls.map(url => ({ url, welcome: null }));
    let ready = false, control = null;

    function say(text, bad) {
      status.textContent = text;
      status.classList.toggle("bad", Boolean(bad));
      config.onStatus?.(text, Boolean(bad));
    }

    async function simulate(event) {
      try {
        const res = await fetch(`${control}/event`, { method: "POST", body: JSON.stringify(event) });
        if (!res.ok) say((await res.json()).error, true);
      } catch { say("The simulator does not answer on " + control, true); }
    }

    function showButtons(welcome, url, count) {
      control = welcome.control_port ? `http://${new URL(url).hostname}:${welcome.control_port}` : null;
      const items = typeof config.sim === "function" ? config.sim(welcome.mode) : config.sim || [];
      bar.hidden = !(control && items.length && welcome.mode === (config.mode || welcome.mode)) || query.get("simbar") === "0";
      if (bar.childElementCount) return;
      bar.append(el("span", { textContent: "Simulate" }));
      for (const item of items) {
        if (([].concat(item.event || item.hold)[0].player || 0) >= count) continue; // no such player
        const button = el("button", { type: "button", textContent: item.label });
        if (item.hold) {
          button.onpointerdown = e => { button.setPointerCapture(e.pointerId); simulate(item.hold[0]); };
          button.onpointerup = button.onpointercancel = () => simulate(item.hold[1]);
        } else button.onclick = () => [].concat(item.event).forEach(simulate);
        bar.append(button);
      }
    }

    function begin() {
      // Players are the channels of all sources, in order.
      const players = [];
      for (const s of sources) {
        s.offset = players.length;
        for (let i = 0; i < s.welcome.channels; i++) players.push({ fs: s.welcome.sample_rate, mains, welcome: s.welcome });
      }
      const first = sources[0].welcome;
      const what = first.device === "replay" ? `Replay of ${first.source}` : first.mock ? "Simulated signal" : "Live signal";
      showButtons(first, sources[0].url, players.length);
      if (first.mode && config.mode && first.mode !== config.mode)
        return say(`This demo needs ${NAMES[config.mode]}, but the source sends ${NAMES[first.mode]}. Start: ${command}`, true);
      if (players.length < (config.needs || 1))
        return say(`This demo needs ${config.needs} players, the source has ${players.length}. Start: ${command}`, true);
      say(`${what}, ${first.sample_rate} Hz${first.filter ? ". The server's own filter is on, which can distort the signal" : ""}`);
      ready = true;
      config.onReady?.(players);
    }

    function connect(source) {
      let ws;
      try { ws = new WebSocket(source.url); } catch { return say(`"${source.url}" is not a WebSocket address`, true); }
      ws.onmessage = message => {
        const frame = JSON.parse(message.data);
        if (frame.status === "connected") {
          source.welcome = frame;
          if (sources.every(s => s.welcome)) begin();
        } else if (ready && Array.isArray(frame.channels))
          frame.channels.forEach((uV, i) => config.onSample(source.offset + i, uV, frame.t, frame.n));
      };
      ws.onclose = () => {
        source.welcome = null;
        ready = false;
        say(`No signal from ${source.url}. Start: ${command}`, true);
        config.onLost?.();
        setTimeout(connect, 1000, source);
      };
    }
    say(`Connecting to ${urls.join(", ")}`);
    sources.forEach(connect);
  }

  return { start, el, option, query, mains };
})();
