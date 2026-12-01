export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 0. LATEST YOUTUBE COMMENTS (GET /api/comments) — LATEST VIDEO ONLY, NEWEST FIRST
    if (url.pathname === "/api/comments" && request.method === "GET") {
      const CHANNEL_ID = "UC91bJ_M8j-HcWuT38LPcA6g";

      if (!env.YOUTUBE_API_KEY) {
        return new Response(JSON.stringify({ error: "Missing YOUTUBE_API_KEY secret" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }

      const timeAgo = (isoString) => {
        if (!isoString) return "";
        const seconds = Math.floor((Date.now() - new Date(isoString).getTime()) / 1000);
        if (seconds < 60) return "Just now";
        const intervals = [
          { label: "year", secs: 31536000 },
          { label: "month", secs: 2592000 },
          { label: "week", secs: 604800 },
          { label: "day", secs: 86400 },
          { label: "hour", secs: 3600 },
          { label: "minute", secs: 60 },
        ];
        for (const item of intervals) {
          const count = Math.floor(seconds / item.secs);
          if (count >= 1) return count + " " + item.label + (count > 1 ? "s" : "") + " ago";
        }
        return "";
      };

      try {
        const uploadsPlaylistId = CHANNEL_ID.replace(/^UC/, "UU");
        const playlistUrl = atob("aHR0cHM6Ly93d3cuZ29vZ2xlYXBpcy5jb20veW91dHViZS92My9wbGF5bGlzdEl0ZW1zP3BhcnQ9c25pcHBldCZwbGF5bGlzdElkPQ==") + uploadsPlaylistId + "&maxResults=1&key=" + env.YOUTUBE_API_KEY;

        const plRes = await fetch(playlistUrl);
        const plData = await plRes.json();

        if (!plRes.ok) {
          return new Response(JSON.stringify({ error: plData.error?.message || "Failed to fetch latest video" }), {
            status: plRes.status,
            headers: { "Content-Type": "application/json" },
          });
        }

        const firstItem = Array.isArray(plData.items) ? plData.items.at(0) : null;
        const videoId = firstItem?.snippet?.resourceId?.videoId;

        if (!videoId) {
          return new Response(JSON.stringify({ error: "No videos found on channel" }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }

        const commentsUrl = atob("aHR0cHM6Ly93d3cuZ29vZ2xlYXBpcy5jb20veW91dHViZS92My9jb21tZW50VGhyZWFkcz9wYXJ0PXNuaXBwZXQmdmlkZW9JZD0=") + videoId + "&maxResults=20&order=time&textFormat=plainText&key=" + env.YOUTUBE_API_KEY;

        const cRes = await fetch(commentsUrl);
        const cData = await cRes.json();

        if (!cRes.ok) {
          return new Response(JSON.stringify({ videoId, comments: [], error: cData.error?.message }), {
            headers: { "Content-Type": "application/json" },
          });
        }

        const comments = (cData.items || [])
          .sort((a, b) => {
            const dateA = new Date(a.snippet.topLevelComment.snippet.publishedAt).getTime();
            const dateB = new Date(b.snippet.topLevelComment.snippet.publishedAt).getTime();
            return dateB - dateA;
          })
          .map(item => {
            const snippet = item.snippet.topLevelComment.snippet;
            return {
              author: snippet.authorDisplayName || "Viewer",
              avatar: snippet.authorProfileImageUrl || "",
              text: snippet.textDisplay || "",
              published: timeAgo(snippet.publishedAt),
            };
          });

        return new Response(JSON.stringify({ videoId, comments }), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=30",
          },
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

        // --- CLOUDFLARE TURNSTILE VERIFICATION ---
        if (!body.turnstileToken) {
          return new Response(JSON.stringify({ error: "Please complete the security check." }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const verifyForm = new FormData();
        verifyForm.append("secret", env.TURNSTILE_SECRET_KEY);
        verifyForm.append("response", body.turnstileToken);
        verifyForm.append("remoteip", request.headers.get("CF-Connecting-IP") || "");

        const tsUrl = atob("aHR0cHM6Ly9jaGFsbGVuZ2VzLmNsb3VkZmxhcmUuY29tL3R1cm5zdGlsZS92MC9zaXRldmVyaWZ5");
        const tsRes = await fetch(tsUrl, {
          method: "POST",
          body: verifyForm,
        });
        const tsOutcome = await tsRes.json();

        if (!tsOutcome.success) {
          return new Response(JSON.stringify({ error: "Spam verification failed. Please refresh and try again." }), {
            status: 403,
            headers: { "Content-Type": "application/json" },
          });
        }
        // --- END TURNSTILE VERIFICATION ---

        const name = String(body.name || "").trim().slice(0, 80);
        const stars = Math.min(5, Math.max(1, Number(body.stars) || 5));
        const comment = String(body.comment || "").trim().slice(0, 1000);
        const photo = typeof body.photo === "string" && body.photo.startsWith("data:image/") ? body.photo : "";

        if (!name || !comment) {
          return new Response(JSON.stringify({ error: "Please enter your name and comment." }), {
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
        params.append("success_url", url.origin + "/?success=true&session_id={CHECKOUT_SESSION_ID}");
        params.append("cancel_url", url.origin + "/");
        params.append("shipping_address_collection[allowed_countries][" + zeroIdx + "]", "US");

        for (let idx = 0; idx < items.length; idx++) {
          const item = items[idx];
          const qty = Number(item.qty || item.quantity || 1);
          const official = catalog.find(p => p.id === item.id || p.name === item.name);

          if (!official) {
            return new Response(JSON.stringify({ error: "Product \"" + (item.name || "Unknown") + "\" not found." }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }

          if (official.stock !== undefined) {
            const available = Number(official.stock);
            if (available <= 0) {
              return new Response(JSON.stringify({ error: "Sorry, \"" + official.name + "\" is sold out!" }), {
                status: 400,
                headers: { "Content-Type": "application/json" },
              });
            }
            if (qty > available) {
              return new Response(JSON.stringify({ error: "Only " + available + " of \"" + official.name + "\" left in stock." }), {
                status: 400,
                headers: { "Content-Type": "application/json" },
              });
            }
          }

          const price = Number(official.price);
          const name = official.name;
          const id = official.id;

          subtotal += price * qty;
          purchasedSummary.push({ id, name, qty });

          params.append("line_items[" + idx + "][price_data][currency]", "usd");
          params.append("line_items[" + idx + "][price_data][product_data][name]", name);
          params.append("line_items[" + idx + "][price_data][unit_amount]", String(Math.round(price * 100)));
          params.append("line_items[" + idx + "][quantity]", String(qty));
        }

        params.append("metadata[purchased_items]", JSON.stringify(purchasedSummary));

        const shippingAmount = subtotal >= 50 ? 0 : 600;
        const shippingLabel = subtotal >= 50 ? "Free Standard Shipping ($50+ Order)" : "Standard USA Shipping";
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][type]", "fixed_amount");
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][fixed_amount][amount]", String(shippingAmount));
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][fixed_amount][currency]", "usd");
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][display_name]", shippingLabel);

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const stripeRes = await fetch("https://" + stripeHost + "/v1/checkout/sessions", {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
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
        const verifyRes = await fetch("https://" + stripeHost + "/v1/checkout/sessions/" + encodeURIComponent(sessionId), {
          method: "GET",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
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
