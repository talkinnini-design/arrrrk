const MAX_AUDIO_BYTES = 24 * 1024 * 1024; // KV value limit is 25 MiB
const MAX_COVER_BYTES = 3 * 1024 * 1024;
const MIN_TTL_SECONDS = 60; // KV requires expiration at least 60 s in the future

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const isHttps = (u) => {
  try {
    return new URL(String(u)).protocol === "https:";
  } catch {
    return false;
  }
};

export async function onRequestPost({ request, env }) {
  const bad = (msg) => json({ error: msg }, 400);

  let form;
  try {
    form = await request.formData();
  } catch {
    return bad("Invalid form data.");
  }

  let meta;
  try {
    meta = JSON.parse(form.get("meta") || "{}");
  } catch {
    return bad("Invalid metadata.");
  }

  const now = Math.floor(Date.now() / 1000);

  const title = String(meta.title || "").trim().slice(0, 120);
  if (!title) return bad("Song name is required.");

  const artists = (Array.isArray(meta.artists) ? meta.artists : [])
    .slice(0, 10)
    .map((a) => ({
      name: String(a?.name || "").trim().slice(0, 80),
      role: a?.role === "Feat." ? "Feat." : "Main",
    }))
    .filter((a) => a.name);
  if (!artists.length) return bad("Add at least one artist.");

  const start = Number(meta.start);
  const end = Number(meta.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    return bad("Invalid start/end time.");
  }

  const publishAt = Math.floor(Number(meta.publishAt));
  const deleteAt = Math.floor(Number(meta.deleteAt));
  if (!Number.isFinite(publishAt) || !Number.isFinite(deleteAt)) return bad("Invalid dates.");
  if (deleteAt <= publishAt) return bad("Expiration must be after publish date.");
  if (deleteAt < now + MIN_TTL_SECONDS) return bad("Expiration date must be in the future.");

  const id = crypto.randomUUID();
  const record = {
    id,
    title,
    artists,
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(meta.releaseDate || "") ? meta.releaseDate : "",
    info: String(meta.info || "").slice(0, 1000),
    start,
    end,
    publishAt,
    deleteAt,
    createdAt: now,
    source: null,
    audioKey: null,
    coverKey: null,
    coverUrl: "",
  };

  const mediaOpts = (contentType) => ({ expiration: deleteAt, metadata: { contentType } });
  const source = meta.source || {};

  if (source.type === "file") {
    const audio = form.get("audio");
    const cover = form.get("cover");
    if (!(audio instanceof File) || !(cover instanceof File)) return bad("Audio and cover are required.");
    if (!audio.type.startsWith("audio/")) return bad("Audio must be an audio file.");
    if (!cover.type.startsWith("image/")) return bad("Cover must be an image.");
    if (audio.size > MAX_AUDIO_BYTES) return bad("Audio exceeds 24 MB.");
    if (cover.size > MAX_COVER_BYTES) return bad("Cover exceeds 3 MB.");

    record.audioKey = `audio:${id}`;
    record.coverKey = `cover:${id}`;
    record.source = { type: "file" };

    await env.ARK_KV.put(record.audioKey, await audio.arrayBuffer(), mediaOpts(audio.type));
    await env.ARK_KV.put(record.coverKey, await cover.arrayBuffer(), mediaOpts(cover.type));
  } else if (source.type === "youtube") {
    const videoId = String(source.videoId || "");
    if (!/^[\w-]{11}$/.test(videoId)) return bad("Invalid YouTube video.");
    record.source = { type: "youtube", videoId };
    record.coverUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  } else if (source.type === "spotify") {
    const url = String(source.url || "");
    if (!url.startsWith("https://open.spotify.com/track/")) return bad("Invalid Spotify track link.");
    record.source = { type: "spotify", url: url.split("?")[0] };
  } else if (source.type === "itunes") {
    if (!isHttps(source.audioUrl)) return bad("Invalid preview audio.");
    record.source = { type: "itunes", audioUrl: source.audioUrl };
  } else {
    return bad("Unknown source type.");
  }

  if (!record.coverKey && isHttps(meta.coverUrl)) record.coverUrl = meta.coverUrl;

  // Metadata is written last; media already carries the same expiration.
  await env.ARK_KV.put(`song:${id}`, JSON.stringify(record), { expiration: deleteAt });

  return json({ ok: true, id }, 201);
}
