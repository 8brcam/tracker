export async function onRequestGet() {
  const CHANNEL_ID = "UC91bJ_M8j-HcWuT38LPcA6g";
  try {
    const rssRes = await fetch(`https://youtube.com{CHANNEL_ID}`);
    const rssText = await rssRes.text();
    const videoIdMatch = rssText.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);

    if (!videoIdMatch) {
      return new Response(JSON.stringify({ error: "No videos found" }), {
        headers: { "Content-Type": "application/json" },
      });
    }
    const videoId = videoIdMatch.at(1);

    const pageRes = await fetch(`https://youtube.com{videoId}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
        "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+999; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg",
      },
    });
    const html = await pageRes.text();

    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    const tokenMatch = html.match(/"continuationCommand":\{"token":"([^"]+)"/);

    if (!apiKeyMatch || !tokenMatch) {
      return new Response(JSON.stringify({
        videoId,
        comments: [],
        debug: { hasKey: !!apiKeyMatch, hasToken: !!tokenMatch }
      }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    const commentRes = await fetch(`https://youtube.com{apiKeyMatch.at(1)}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: "WEB",
            clientVersion: "2.20240501.01.00",
            hl: "en",
            gl: "US",
          },
        },
        continuation: tokenMatch.at(1),
      }),
    });
    const data = await commentRes.json();

    const comments = [];
    const mutations = data?.frameworkUpdates?.entityBatchUpdate?.mutations || [];
    for (const m of mutations) {
      const c = m?.payload?.commentEntityPayload;
      if (c?.properties?.content?.content) {
        comments.push({
          author: c.author?.displayName || "Viewer",
          avatar: c.author?.avatarThumbnailUrl || "",
          text: c.properties.content.content,
          published: c.properties.publishedTime || "",
        });
      }
    }

    return new Response(JSON.stringify({ videoId, comments: comments.slice(0, 10) }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
