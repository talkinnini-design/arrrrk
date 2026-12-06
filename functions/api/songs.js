const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });

// Returns only songs whose publish date has arrived and whose expiration is still ahead.
// KV also removes the records themselves at `expiration`, so this filter is a safety net.
export async function onRequestGet({ env }) {
  const now = Math.floor(Date.now() / 1000);
  const songs = [];
  let cursor;

  do {
    const page = await env.ARK_KV.list({ prefix: "song:", cursor });
    const records = await Promise.all(page.keys.map((k) => env.ARK_KV.get(k.name, { type: "json" })));
    for (const s of records) {
      if (s && s.publishAt <= now && s.deleteAt > now) songs.push(s);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  songs.sort((a, b) => b.publishAt - a.publishAt);
  return json({ songs });
}
