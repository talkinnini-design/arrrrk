const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Serves audio/cover blobs from KV with HTTP Range support (needed for seeking in <audio>).
// Once the expiration passes, KV returns null and this responds 404.
export async function onRequestGet({ params, request, env }) {
  const id = params.id;
  if (!ID_RE.test(id)) return new Response("Not found", { status: 404 });

  const kind = new URL(request.url).searchParams.get("kind") === "cover" ? "cover" : "audio";
  const hit = await env.ARK_KV.getWithMetadata(`${kind}:${id}`, { type: "arrayBuffer" });
  if (!hit || !hit.value) return new Response("Not found", { status: 404 });

  const total = hit.value.byteLength;
  const contentType = hit.metadata?.contentType || (kind === "cover" ? "image/jpeg" : "audio/mpeg");
  const headers = new Headers({
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=300",
  });

  const range = request.headers.get("Range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === "" && m[2] === "")) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
    }
    let start;
    let end;
    if (m[1] === "") {
      start = Math.max(0, total - parseInt(m[2], 10));
      end = total - 1;
    } else {
      start = parseInt(m[1], 10);
      end = m[2] === "" ? total - 1 : Math.min(parseInt(m[2], 10), total - 1);
    }
    if (start >= total || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${total}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(hit.value.slice(start, end + 1), { status: 206, headers });
  }

  headers.set("Content-Length", String(total));
  return new Response(hit.value, { status: 200, headers });
}
