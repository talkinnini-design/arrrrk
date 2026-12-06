const $ = (s) => document.querySelector(s);
const MAX_AUDIO = 24 * 1024 * 1024;

const state = {
  mode: "file",
  artists: [],
  audioFile: null,
  audioDuration: 0,
  coverBlob: null,
  source: null,
  coverUrl: "",
};

/* ---------- helpers ---------- */

function el(tag, props = {}, children = []) {
  const { attrs = {}, ...rest } = props;
  const node = document.createElement(tag);
  Object.assign(node, rest);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of [].concat(children)) {
    if (c !== null && c !== undefined && c !== false) node.append(c);
  }
  return node;
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function toSeconds(str) {
  const s = String(str || "").trim();
  if (!s) return NaN;
  const parts = s.split(":").map(Number);
  if (parts.length < 1 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

function toUnix(dateStr, endOfDay = false) {
  return Math.floor(Date.parse(dateStr + "T00:00:00Z") / 1000) + (endOfDay ? 86399 : 0);
}

function fmtDate(unix) {
  return new Date(unix * 1000).toISOString().slice(0, 10);
}

function todayISO(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

function setMsg(text, isError = false) {
  const m = $("#formMsg");
  m.textContent = text;
  m.classList.toggle("error", isError);
}

/* ---------- drawers ---------- */

function closeDrawers() {
  document.querySelectorAll(".drawer").forEach((d) => {
    d.classList.remove("open");
    d.setAttribute("aria-hidden", "true");
  });
  $("#overlay").hidden = true;
}

function openDrawer(drawer) {
  closeDrawers();
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  $("#overlay").hidden = false;
}

$("#btnInfo").onclick = () => openDrawer($("#infoDrawer"));
$("#btnUpload").onclick = () => openDrawer($("#uploadDrawer"));
document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = closeDrawers));
$("#overlay").onclick = closeDrawers;
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeDrawers();
});

/* ---------- tabs (upload drawer) ---------- */

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === mode));
  $("#modeFile").classList.toggle("hidden", mode !== "file");
  $("#modeLink").classList.toggle("hidden", mode !== "link");
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.onclick = () => {
    setMode(tab.dataset.mode);
    state.source = null;
    state.coverUrl = "";
    setMsg("");
  };
});

/* ---------- artists (added by hand) ---------- */

function renderChips() {
  const box = $("#artistChips");
  box.innerHTML = "";
  state.artists.forEach((a, i) => {
    box.append(
      el("span", { className: "chip" }, [
        el("b", { textContent: a.role }),
        " " + a.name,
        el("button", {
          type: "button",
          className: "chip-x",
          textContent: "×",
          attrs: { "aria-label": `Remove ${a.name}` },
          onclick: () => {
            state.artists.splice(i, 1);
            renderChips();
          },
        }),
      ])
    );
  });
}

function addArtist(name, role) {
  name = String(name || "").trim();
  if (!name) return false;
  if (state.artists.length >= 10) {
    setMsg("Maximum 10 artists.", true);
    return false;
  }
  if (state.artists.some((a) => a.name.toLowerCase() === name.toLowerCase())) return false;
  state.artists.push({ name, role: role === "Feat." ? "Feat." : "Main" });
  renderChips();
  return true;
}

$("#addArtistBtn").onclick = () => {
  if (addArtist($("#artistName").value, $("#artistRole").value)) $("#artistName").value = "";
  $("#artistName").focus();
};
$("#artistName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("#addArtistBtn").click();
  }
});

/* ---------- file inputs ---------- */

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => reject(new Error("Invalid image"));
    img.src = url;
  });
}

async function compressCover(file) {
  const img = await loadImage(file);
  const max = 800;
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(img, 0, 0, w, h);
  let blob = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.85));
  if (!blob || blob.type !== "image/webp") {
    blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.88));
  }
  return blob;
}

$("#audioInput").onchange = (e) => {
  const f = e.target.files[0];
  state.audioFile = null;
  state.audioDuration = 0;
  if (!f) return;
  if (f.size > MAX_AUDIO) {
    e.target.value = "";
    setMsg("Audio is larger than 24 MB. Export a shorter or lower-bitrate file.", true);
    return;
  }
  if (!f.type.startsWith("audio/") && !/\.(mp3|wav)$/i.test(f.name)) {
    e.target.value = "";
    setMsg("Audio must be an .mp3 or .wav file.", true);
    return;
  }
  state.audioFile = f;
  const url = URL.createObjectURL(f);
  const probe = new Audio();
  probe.preload = "metadata";
  probe.onloadedmetadata = () => {
    state.audioDuration = probe.duration;
    URL.revokeObjectURL(url);
    setMsg(`Audio loaded · length ${fmt(probe.duration)}`);
  };
  probe.onerror = () => {
    state.audioFile = null;
    setMsg("Could not read this audio file.", true);
  };
  probe.src = url;
};

$("#coverInput").onchange = async (e) => {
  const f = e.target.files[0];
  state.coverBlob = null;
  if (!f) return;
  if (!f.type.startsWith("image/")) {
    setMsg("Cover must be an image.", true);
    return;
  }
  try {
    state.coverBlob = await compressCover(f);
    const preview = $("#coverPreview");
    preview.src = URL.createObjectURL(state.coverBlob);
    preview.classList.remove("hidden");
    setMsg("");
  } catch {
    setMsg("Could not process this image.", true);
  }
};

/* ---------- links (YouTube / Spotify, public oEmbed) ---------- */

const isYouTube = (q) => /youtu\.?be|youtube\.com/i.test(q);
const isSpotify = (q) => /open\.spotify\.com/i.test(q);

async function fromYouTube(url) {
  const id = (url.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/) || [])[1];
  if (!id) throw new Error("Invalid YouTube link.");
  const watch = `https://www.youtube.com/watch?v=${id}`;
  const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`);
  if (!r.ok) throw new Error("YouTube metadata not available.");
  const d = await r.json();
  return {
    title: d.title || "",
    artist: (d.author_name || "").replace(/ - Topic$/, ""),
    cover: d.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    source: { type: "youtube", videoId: id },
    label: "YouTube",
  };
}

async function fromSpotify(url) {
  if (!url.startsWith("https://open.spotify.com/track/")) throw new Error("Use a Spotify track link.");
  const clean = url.split("?")[0];
  const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(clean)}`);
  if (!r.ok) throw new Error("Spotify metadata not available.");
  const d = await r.json();
  return {
    title: d.title || "",
    artist: "",
    cover: d.thumbnail_url || "",
    source: { type: "spotify", url: clean },
    label: "Spotify",
  };
}

async function resolveLink(q) {
  q = String(q || "").trim();
  if (!q) throw new Error("Paste a link first.");
  if (isYouTube(q)) return fromYouTube(q);
  if (isSpotify(q)) return fromSpotify(q);
  throw new Error("Paste a YouTube or Spotify link. To add artists, use Upload New Song Post.");
}

function useResult(item) {
  state.source = item.source;
  state.coverUrl = item.cover || "";
  $("#title").value = item.title;
  if (item.artist) addArtist(item.artist, "Main");
  setMsg(`Source set: ${item.label}. Now set start and end time.`);
}

function openUploadWith(item) {
  openDrawer($("#uploadDrawer"));
  setMode("link");
  useResult(item);
}

function renderSearchResult(items) {
  const box = $("#songResults");
  box.innerHTML = "";
  items.forEach((item, i) => {
    box.append(
      el("div", { className: "song-item", style: { animationDelay: `${i * 80}ms` } }, [
        el("img", { src: item.cover, alt: "" }),
        el("div", {}, [el("strong", { textContent: item.title }), el("span", { textContent: `${item.artist || "—"} · ${item.label}` })]),
        el("div", { className: "song-actions" }, [
          el("button", { type: "button", className: "btn primary", textContent: "Use", onclick: () => openUploadWith(item) }),
        ]),
      ])
    );
  });
}

$("#searchForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const status = $("#searchStatus");
  $("#searchBlock").hidden = false;
  $("#songResults").innerHTML = "";
  status.textContent = "Reading link…";
  try {
    const item = await resolveLink($("#q").value);
    status.textContent = "";
    renderSearchResult([item]);
  } catch (err) {
    status.textContent = err.message;
  }
});

$("#clearSearch").onclick = () => {
  $("#searchBlock").hidden = true;
  $("#songResults").innerHTML = "";
  $("#searchStatus").textContent = "";
};

function renderDrawerResults(items) {
  const ul = $("#results");
  ul.innerHTML = "";
  items.forEach((item) => {
    ul.append(
      el("li", {}, [
        el("img", { src: item.cover, alt: "" }),
        el("div", {}, [el("strong", { textContent: item.title }), el("span", { textContent: item.label })]),
        el("button", { type: "button", className: "btn", textContent: "Use", onclick: () => useResult(item) }),
      ])
    );
  });
}

async function runDrawerLink() {
  $("#results").innerHTML = "";
  setMsg("Reading link…");
  try {
    const item = await resolveLink($("#linkInput").value);
    setMsg("");
    renderDrawerResults([item]);
  } catch (err) {
    setMsg(err.message, true);
  }
}

$("#linkBtn").onclick = runDrawerLink;
$("#linkInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runDrawerLink();
  }
});

/* ---------- submit ---------- */

function buildPayload() {
  const title = $("#title").value.trim();
  if (!title) throw new Error("Song name is required.");
  if (!state.artists.length) throw new Error("Add at least one artist.");

  const start = toSeconds($("#start").value);
  const end = toSeconds($("#end").value);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error("Start and end must look like 00:30.");
  if (end <= start) throw new Error("End time must be after start time.");

  const pub = $("#publishDate").value;
  const del = $("#deleteDate").value;
  if (!pub || !del) throw new Error("Set both publish and expiration dates.");
  const publishAt = toUnix(pub);
  const deleteAt = toUnix(del, true);
  if (deleteAt <= publishAt) throw new Error("Expiration must be after the publish date.");
  if (deleteAt <= Math.floor(Date.now() / 1000)) throw new Error("Expiration date must be in the future.");

  let source;
  if (state.mode === "file") {
    if (!state.audioFile) throw new Error("Upload an audio file.");
    if (!state.coverBlob) throw new Error("Upload a cover image.");
    if (state.audioDuration && end > state.audioDuration + 0.5) {
      throw new Error(`End time is past the audio length (${fmt(state.audioDuration)}).`);
    }
    source = { type: "file" };
  } else {
    if (!state.source) throw new Error("Paste a link and pick it first.");
    source = state.source;
  }

  return {
    title,
    artists: state.artists,
    releaseDate: $("#releaseDate").value,
    info: $("#info").value.trim(),
    start,
    end,
    publishAt,
    deleteAt,
    source,
    coverUrl: state.mode === "link" ? state.coverUrl : "",
  };
}

function resetForm() {
  $("#uploadForm").reset();
  state.artists = [];
  state.audioFile = null;
  state.audioDuration = 0;
  state.coverBlob = null;
  state.source = null;
  state.coverUrl = "";
  $("#coverPreview").classList.add("hidden");
  $("#results").innerHTML = "";
  setMode("file");
  $("#publishDate").value = todayISO();
  $("#deleteDate").value = todayISO(30);
  renderChips();
}

$("#uploadForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#submitBtn");
  try {
    const meta = buildPayload();
    btn.disabled = true;
    setMsg("Uploading…");

    const fd = new FormData();
    if (state.mode === "file") {
      fd.append("audio", state.audioFile, state.audioFile.name);
      fd.append("cover", state.coverBlob, "cover.webp");
    }
    fd.append("meta", JSON.stringify(meta));

    const r = await fetch("/api/upload", { method: "POST", body: fd });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Upload failed.");

    resetForm();
    setMsg("Published. It will appear in the feed on its publish date.");
    loadSongs();
  } catch (err) {
    setMsg(err.message || "Upload failed.", true);
  } finally {
    btn.disabled = false;
  }
});

/* ---------- player ---------- */

function audioPlayer(url, start, end) {
  const audio = new Audio();
  audio.preload = "metadata";
  audio.src = url;

  const seg = Math.max(0.1, end - start);
  const wrap = el("div", { className: "player" });
  const playBtn = el("button", { type: "button", className: "btn play", textContent: "Play" });
  const eq = el("span", { className: "eq" }, [el("span"), el("span"), el("span")]);
  const bar = el("input", { type: "range", min: 0, max: seg, step: 0.1, value: 0, className: "bar", attrs: { "aria-label": "Seek" } });
  const vol = el("input", { type: "range", min: 0, max: 1, step: 0.01, value: 1, className: "vol", attrs: { "aria-label": "Volume" } });
  const elapsed = el("span", { className: "time", textContent: "00:00" });
  const remain = el("span", { className: "time", textContent: "-" + fmt(seg) });

  audio.addEventListener("loadedmetadata", () => {
    audio.currentTime = Math.min(start, Math.max(0, audio.duration - 0.1));
  });

  playBtn.onclick = async () => {
    if (audio.paused) {
      if (audio.currentTime < start || audio.currentTime >= end) audio.currentTime = start;
      try {
        await audio.play();
      } catch {
        playBtn.textContent = "Play";
      }
    } else {
      audio.pause();
    }
  };

  audio.addEventListener("play", () => {
    playBtn.textContent = "Pause";
    wrap.classList.add("playing");
  });
  audio.addEventListener("pause", () => {
    playBtn.textContent = "Play";
    wrap.classList.remove("playing");
  });

  audio.addEventListener("timeupdate", () => {
    if (audio.currentTime >= end) {
      audio.pause();
      audio.currentTime = start;
    }
    const pos = Math.min(seg, Math.max(0, audio.currentTime - start));
    bar.value = pos;
    elapsed.textContent = fmt(pos);
    remain.textContent = "-" + fmt(seg - pos);
  });

  bar.oninput = () => {
    audio.currentTime = start + Number(bar.value);
  };
  vol.oninput = () => {
    audio.volume = Number(vol.value);
  };

  wrap.append(
    el("div", { className: "player-row" }, [playBtn, eq, elapsed, bar, remain]),
    el("div", { className: "player-row" }, [el("span", { className: "small mono", textContent: "Vol" }), vol])
  );
  return wrap;
}

function playerFor(song) {
  const src = song.source || {};
  if (src.type === "youtube") {
    return el("iframe", {
      className: "yt",
      src: `https://www.youtube-nocookie.com/embed/${src.videoId}?start=${song.start}&end=${song.end}`,
      allow: "accelerometer; encrypted-media; picture-in-picture",
      title: song.title,
    });
  }
  if (src.type === "spotify") {
    return el("a", {
      className: "btn",
      href: src.url,
      target: "_blank",
      rel: "noopener noreferrer",
      textContent: "Open on Spotify ↗",
    });
  }
  const url = src.type === "file" ? `/api/media/${song.id}?kind=audio` : src.audioUrl;
  return url ? audioPlayer(url, song.start, song.end) : null;
}

/* ---------- feed ---------- */

function renderCard(song, index) {
  const mains = song.artists.filter((a) => a.role !== "Feat.").map((a) => a.name).join(", ");
  const feats = song.artists.filter((a) => a.role === "Feat.").map((a) => a.name).join(", ");
  const artistLine = [mains, feats ? "feat. " + feats : ""].filter(Boolean).join(" ");
  const cover = song.coverKey ? `/api/media/${song.id}?kind=cover` : song.coverUrl || "";

  return el("article", { className: "card", style: { animationDelay: `${index * 90}ms` } }, [
    el("img", { className: "cover", src: cover, alt: "", loading: "lazy" }),
    el("div", { className: "card-body" }, [
      el("p", {
        className: "small mono",
        textContent: `Released ${song.releaseDate || "—"} · Live ${fmtDate(song.publishAt)} → ${fmtDate(song.deleteAt)}`,
      }),
      el("h3", { textContent: song.title }),
      el("p", { className: "artists", textContent: artistLine }),
      song.info ? el("p", { className: "info", textContent: song.info }) : null,
      playerFor(song),
    ]),
  ]);
}

async function loadSongs() {
  const feed = $("#feed");
  const status = $("#feedStatus");
  status.textContent = "Loading…";
  try {
    const r = await fetch("/api/songs", { cache: "no-store" });
    if (!r.ok) throw new Error();
    const data = await r.json();
    feed.innerHTML = "";
    $("#count").textContent = `${data.songs.length} active`;
    if (!data.songs.length) {
      status.textContent = "No active releases yet.";
      return;
    }
    status.textContent = "";
    data.songs.forEach((s, i) => feed.append(renderCard(s, i)));
  } catch {
    status.textContent = "Could not load releases.";
  }
}

resetForm();
loadSongs();
