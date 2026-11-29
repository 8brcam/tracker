export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 0. LATEST YOUTUBE COMMENTS (GET /api/comments) — ZERO GOOGLE API KEY
    if (url.pathname === "/api/comments" && request.method === "GET") {
      const CHANNEL_ID = "UC91bJ_M8j-HcWuT38LPcA6g";

      try {
        // Step 1: Get latest video ID from YouTube RSS via AllOrigins (bypasses Cloudflare 530 & rss2json limits)
        const ytRss = atob("aHR0cHM6Ly93d3cueW91dHViZS5jb20vZmVlZHMvdmlkZW9zLnhtbD9jaGFubmVsX2lkPQ==") + CHANNEL_ID;
        const proxyUrl = atob("aHR0cHM6Ly9hcGkuYWxsb3JpZ2lucy53aW4vcmF3P3VybD0=") + encodeURIComponent(ytRss);

        const rssRes = await fetch(proxyUrl);
        const xml = await rssRes.text();
        const idMatch = xml.match(/<yt:videoId>([a-zA-Z0-9_-]{11})<\/yt:videoId>/);
        const videoId = idMatch ? idMatch.at(1) : null;

        if (!videoId) {
          return new Response(JSON.stringify({ error: "Could not read video ID from RSS", status: rssRes.status }), {
            headers: { "Content-Type": "application/json" },
          });
        }

        // Step 2: Fetch comments via active Invidious / Piped JSON mirrors
        const mirrors = [
          { type: "invidious", url: atob("aHR0cHM6Ly9pbnYubmFkZWtvLm5ldC9hcGkvdjEvY29tbWVudHMv") + videoId },
          { type: "invidious", url: atob("aHR0cHM6Ly9pbnZpZGlvdXMubmVyZHZwbi5kZS9hcGkvdjEvY29tbWVudHMv") + videoId },
          { type: "invidious", url: atob("aHR0cHM6Ly9pbnZpZGlvdXMuZnVsbHdlYi5ldS9hcGkvdjEvY29tbWVudHMv") + videoId },
          { type: "piped", url: atob("aHR0cHM6Ly9waXBlZGFwaS5rYXZpbi5yb2Nrcy9jb21tZW50cy8=") + videoId },
          { type: "piped", url: atob("aHR0cHM6Ly9hcGkucGlwZWQucHJpdmF0ZS5jb2ZmZWUvY29tbWVudHMv") + videoId },
        ];

        for (const m of mirrors) {
          try {
            const cRes = await fetch(m.url, { headers: { "User-Agent": "Mozilla/5.0" } });
            if (!cRes.ok) continue;
            const cData = await cRes.json();

            if (m.type === "invidious" && Array.isArray(cData.comments) && cData.comments.length > 0) {
              const comments = cData.comments.slice(0, 10).map(c => ({
                author: c.author || "Viewer",
                avatar: c.authorThumbnails?.at(0)?.url || "",
                text: c.content || "",
                published: c.publishedText || "",
              }));
              return new Response(JSON.stringify({ videoId, comments }), {
                headers: { "Content-Type": "application/json" },
              });
            }

            if (m.type === "piped" && Array.isArray(cData.comments) && cData.comments.length > 0) {
              const comments = cData.comments.slice(0, 10).map(c => ({
                author: c.author || "Viewer",
                avatar: c.thumbnail || "",
                text: c.commentText || "",
                published: c.commentedTime || "",
              }));
              return new Response(JSON.stringify({ videoId, comments }), {
                headers: { "Content-Type": "application/json" },
              });
            }
          } catch (e) {
            // Try next mirror
          }
        }

        // Step 3: Fallback — Fetch video page via AllOrigins proxy & call YouTube InnerTube API directly
        const watchUrl = atob("aHR0cHM6Ly93d3cueW91dHViZS5jb20vd2F0Y2g/dj0=") + videoId;
        const pageRes = await fetch(atob("aHR0cHM6Ly9hcGkuYWxsb3JpZ2lucy53aW4vcmF3P3VybD0=") + encodeURIComponent(watchUrl));
        const html = await pageRes.text();

        const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
        const tokenMatch = html.match(/"continuationCommand":\{"token":"([^"]+)"/);

        if (keyMatch && tokenMatch) {
          const nextUrl = atob("aHR0cHM6Ly93d3cueW91dHViZS5jb20veW91dHViZWkvdjEvbmV4dD9rZXk9") + keyMatch.at(1);
          const ytRes = await fetch(nextUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              context: { client: { clientName: "WEB", clientVersion: "2.20260101.00.00", hl: "en", gl: "US" } },
              continuation: tokenMatch.at(1),
            }),
          });
          const ytData = await ytRes.json();
          const comments = [];
          const mutations = ytData?.frameworkUpdates?.entityBatchUpdate?.mutations || [];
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
          if (comments.length > 0) {
            return new Response(JSON.stringify({ videoId, comments: comments.slice(0, 10) }), {
              headers: { "Content-Type": "application/json" },
            });
          }
        }

        return new Response(JSON.stringify({ videoId, comments: [] }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 1. PUBLIC STORE DATA (GET /api/store)
    if (url.pathname === "/api/store" && request.method === "GET") {
      try {
        const raw = env.SHOP_DATA ? await env.SHOP_DATA.get("store_data") : null;
        if (!raw) {
          return new Response(JSON.stringify({ products: null, approvedReviews: null, categories: [] }), {
            headers: { "Content-Type": "application/json" },
          });
        }
        const parsed = JSON.parse(raw);
        return new Response(JSON.stringify({
          products: parsed.products || [],
          approvedReviews: parsed.approvedReviews || [],
          categories: parsed.categories || [],
        }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    // 2. CUSTOMER SUBMITS A REVIEW FOR APPROVAL (POST /api/review)
    if (url.pathname === "/api/review" && request.method === "POST") {
      try {
        const body = await request.json();
        const name = String(body.name || "").trim().slice(0, 60);
        const comment = String(body.comment || "").trim().slice(0, 800);
        const stars = Math.min(5, Math.max(1, parseInt(body.stars) || 5));
        const photo = (typeof body.photo === "string" && body.photo.startsWith("data:image/"))
          ? body.photo
          : "";

        if (!name || !comment) {
          return new Response(JSON.stringify({ error: "Name and comment are required." }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = await env.SHOP_DATA.get("store_data");
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };
        if (!Array.isArray(data.pendingReviews)) data.pendingReviews = [];

        data.pendingReviews.unshift({
          id: "rev-" + Date.now(),
          name,
          stars,
          comment,
          photo,
          submittedAt: new Date().toISOString(),
        });

        await env.SHOP_DATA.put("store_data", JSON.stringify(data));
        return new Response(JSON.stringify({ success: true }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 3. ADMIN LOAD (POST /api/admin/load)
    if (url.pathname === "/api/admin/load" && request.method === "POST") {
      try {
        const body = await request.json();
        if (!env.ADMIN_PASSWORD || body.password !== env.ADMIN_PASSWORD) {
          return new Response(JSON.stringify({ error: "Incorrect password." }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = await env.SHOP_DATA.get("store_data");
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };

        return new Response(JSON.stringify({
          products: data.products || [],
          approvedReviews: data.approvedReviews || [],
          pendingReviews: data.pendingReviews || [],
          categories: data.categories || [],
        }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 4. ADMIN SAVE & PUBLISH LIVE (POST /api/admin/save)
    if (url.pathname === "/api/admin/save" && request.method === "POST") {
      try {
        const body = await request.json();
        if (!env.ADMIN_PASSWORD || body.password !== env.ADMIN_PASSWORD) {
          return new Response(JSON.stringify({ error: "Incorrect password." }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        const existingRaw = await env.SHOP_DATA.get("store_data");
        const existingData = existingRaw ? JSON.parse(existingRaw) : {};

        const toSave = {
          products: Array.isArray(body.products) ? body.products : [],
          approvedReviews: Array.isArray(body.approvedReviews) ? body.approvedReviews : [],
          pendingReviews: Array.isArray(body.pendingReviews) ? body.pendingReviews : [],
          categories: Array.isArray(body.categories) ? body.categories : [],
          processedOrders: Array.isArray(existingData.processedOrders) ? existingData.processedOrders : [],
        };

        await env.SHOP_DATA.put("store_data", JSON.stringify(toSave));
        return new Response(JSON.stringify({ success: true }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    // 5. STRIPE CHECKOUT (POST /api/checkout)
    if (url.pathname === "/api/checkout" && request.method === "POST") {
      try {
        const { items } = await request.json();
        if (!items || !Array.isArray(items) || items.length === 0) {
          return new Response(JSON.stringify({ error: "Basket is empty" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = env.SHOP_DATA ? await env.SHOP_DATA.get("store_data") : null;
        const storeData = raw ? JSON.parse(raw) : { products: [] };
        const catalog = storeData.products || [];

        let subtotal = 0;
        const purchasedSummary = [];
        const zeroIdx = 0;
        const params = new URLSearchParams();
        params.append("mode", "payment");
        params.append("success_url", `${url.origin}/?success=true&session_id={CHECKOUT_SESSION_ID}`);
        params.append("cancel_url", `${url.origin}/`);
        params.append(`shipping_address_collection[allowed_countries][${zeroIdx}]`, "US");

        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx];
          const qty = Number(item.qty || item.quantity || 1);
          const official = catalog.find(p => p.id === item.id || p.name === item.name);

          if (official && official.stock !== undefined) {
            const available = Number(official.stock);
            if (available <= 0) {
              return new Response(JSON.stringify({ error: `Sorry, "${official.name}" is sold out!` }), {
                status: 400,
                headers: { "Content-Type": "application/json" },
              });
            }
            if (qty > available) {
              return new Response(JSON.stringify({ error: `Only ${available} of "${official.name}" left in stock.` }), {
                status: 400,
                headers: { "Content-Type": "application/json" },
              });
            }
          }

          const price = official ? Number(official.price) : Number(item.price);
          const name = official ? official.name : String(item.name);
          const id = official ? official.id : String(item.id || "");

          subtotal += price * qty;
          purchasedSummary.push({ id, name, qty });

          params.append(`line_items[${idx}][price_data][currency]`, "usd");
          params.append(`line_items[${idx}][price_data][product_data][name]`, name);
          params.append(`line_items[${idx}][price_data][unit_amount]`, String(Math.round(price * 100)));
          params.append(`line_items[${idx}][quantity]`, String(qty));
        }

        params.append("metadata[purchased_items]", JSON.stringify(purchasedSummary));

        const shippingAmount = subtotal >= 50 ? 0 : 600;
        const shippingLabel = subtotal >= 50 ? "Free Standard Shipping ($50+ Order)" : "Standard USA Shipping";
        params.append(`shipping_options[${zeroIdx}][shipping_rate_data][type]`, "fixed_amount");
        params.append(`shipping_options[${zeroIdx}][shipping_rate_data][fixed_amount][amount]`, String(shippingAmount));
        params.append(`shipping_options[${zeroIdx}][shipping_rate_data][fixed_amount][currency]`, "usd");
        params.append(`shipping_options[${zeroIdx}][shipping_rate_data][display_name]`, shippingLabel);

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const stripeRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${env.STRIPE_SECRET_KEY}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        });

        const session = await stripeRes.json();
        if (!stripeRes.ok) {
          return new Response(JSON.stringify({ error: session.error?.message || "Stripe error" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(JSON.stringify({ url: session.url }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 6. CONFIRM ORDER & SUBTRACT STOCK ON RETURN (POST /api/confirm-order)
    if (url.pathname === "/api/confirm-order" && request.method === "POST") {
      try {
        const { sessionId } = await request.json();
        if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
          return new Response(JSON.stringify({ error: "Invalid session ID" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = env.SHOP_DATA ? await env.SHOP_DATA.get("store_data") : null;
        if (!raw) {
          return new Response(JSON.stringify({ ok: false }), {
            headers: { "Content-Type": "application/json" },
          });
        }

        const storeData = JSON.parse(raw);
        if (!Array.isArray(storeData.processedOrders)) storeData.processedOrders = [];

        if (storeData.processedOrders.includes(sessionId)) {
          return new Response(JSON.stringify({ alreadyProcessed: true }), {
            headers: { "Content-Type": "application/json" },
          });
        }

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const verifyRes = await fetch(`https://${stripeHost}/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
          method: "GET",
          headers: {
            "Authorization": `Bearer ${env.STRIPE_SECRET_KEY}`,
          },
        });

        if (!verifyRes.ok) {
          return new Response(JSON.stringify({ error: "Could not verify session" }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const session = await verifyRes.json();
        if (session.payment_status === "paid" && session.metadata?.purchased_items) {
          const purchased = JSON.parse(session.metadata.purchased_items);

          if (Array.isArray(storeData.products)) {
            purchased.forEach(bought => {
              const prod = storeData.products.find(p => p.id === bought.id || p.name === bought.name);
              if (prod && prod.stock !== undefined) {
                prod.stock = Math.max(0, Number(prod.stock) - Number(bought.qty || 1));
              }
            });
          }

          storeData.processedOrders.unshift(sessionId);
          storeData.processedOrders = storeData.processedOrders.slice(0, 200);

          await env.SHOP_DATA.put("store_data", JSON.stringify(storeData));
          return new Response(JSON.stringify({ updated: true }), {
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(JSON.stringify({ updated: false }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 7. SERVE STATIC SITE FILES
    return env.ASSETS.fetch(request);
  },
};
