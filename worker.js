const delayFail = () => new Promise(r => setTimeout(r, 900));

// Helper: Verify Stripe Webhook Signature (HMAC-SHA256 + 5-min Replay Protection)
async function verifyStripeSignature(rawBody, sigHeader, secret) {
  if (!sigHeader || !secret) return false;
  const parts = Object.fromEntries(sigHeader.split(",").map(p => p.split("=")));
  if (!parts.t || !parts.v1) return false;

  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(`${parts.t}.${rawBody}`));
  const expected = Array.from(new Uint8Array(signed)).map(b => b.toString(16).padStart(2, "0")).join("");
  return expected === parts.v1;
}

// Helper: Create & Verify HttpOnly Admin Session Cookie (valid for 4 hours)
async function signAdminSession(secret, expiresAt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`nccq-admin:${expiresAt}`));
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
  return `${expiresAt}.${hex}`;
}

async function isAdminAuthorized(request, env, bodyPassword) {
  if (!env.ADMIN_PASSWORD) return false;
  if (bodyPassword && bodyPassword === env.ADMIN_PASSWORD) return true;

  const cookieHeader = request.headers.get("Cookie") || "";
  const match = cookieHeader.match(/(?:^|;\s*)nccq_session=([^;]+)/);
  if (!match) return false;

  const [expStr, sig] = match[1].split(".");
  const exp = Number(expStr);
  if (!exp || Date.now() > exp || !sig) return false;

  const expected = await signAdminSession(env.ADMIN_PASSWORD, exp);
  return `${expStr}.${sig}` === expected;
}

// Helper: Deduct Stock & Record Order Summary Once Per Paid Session
async function deductStockOnce(env, session) {
  if (session.payment_status !== "paid" || !session.metadata?.purchased_items) {
    return { updated: false };
  }

  const raw = env.SHOP_DATA ? await env.SHOP_DATA.get("store_data") : null;
  if (!raw) return { ok: false };

  const storeData = JSON.parse(raw);
  if (!Array.isArray(storeData.processedOrders)) storeData.processedOrders = [];
  if (!Array.isArray(storeData.recentOrders)) storeData.recentOrders = [];

  if (storeData.processedOrders.includes(session.id)) {
    return { alreadyProcessed: true };
  }

  const purchased = JSON.parse(session.metadata.purchased_items);
  const itemSummaries = [];

  if (Array.isArray(storeData.products)) {
    purchased.forEach(bought => {
      const qty = Number(bought.qty || 1);
      const prod = storeData.products.find(p => p.id === bought.id || p.name === bought.name);
      if (prod) {
        if (prod.stock !== undefined) {
          prod.stock = Math.max(0, Number(prod.stock) - qty);
        }
        itemSummaries.push(`${qty}x ${prod.name}`);
      } else {
        itemSummaries.push(`${qty}x ${bought.name || bought.id || "Item"}`);
      }
    });
  }

  const shippingInfo =
    session.collected_information?.shipping_details ||
    session.shipping_details ||
    null;

  const customerName =
    shippingInfo?.name ||
    session.customer_details?.name ||
    "Customer";
  const customerEmail = session.customer_details?.email || "";
  const addr = shippingInfo?.address || session.customer_details?.address || null;
  const shippingAddress = addr
    ? [
        addr.line1,
        addr.line2,
        [addr.city, addr.state, addr.postal_code].filter(Boolean).join(", "),
        addr.country,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  const totalPaid =
    typeof session.amount_total === "number"
      ? +(session.amount_total / 100).toFixed(2)
      : 0;

  const noteField = Array.isArray(session.custom_fields)
    ? session.custom_fields.find(f => f.key === "order_note")
    : null;
  const orderNote = noteField?.text?.value ? String(noteField.text.value).trim().slice(0, 300) : "";

  storeData.recentOrders.unshift({
    id: session.id,
    date: new Date().toISOString(),
    customerName,
    customerEmail,
    shippingAddress,
    items: itemSummaries,
    total: totalPaid,
    orderNote,
    packed: false,
  });
  storeData.recentOrders = storeData.recentOrders.slice(0, 1000);

  storeData.processedOrders.unshift(session.id);
  storeData.processedOrders = storeData.processedOrders.slice(0, 200);

  await env.SHOP_DATA.put("store_data", JSON.stringify(storeData));
  return { updated: true };
}

// Helper: Save Base64 data:image/... into its own KV key and return /api/img/<key>
async function uploadDataUrlToKV(env, dataUrl, prefix = "img") {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return dataUrl;
  if (!env.SHOP_DATA) return dataUrl;

  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return "";

  const header = dataUrl.slice(5, commaIdx);
  const base64Data = dataUrl.slice(commaIdx + 1);
  const contentType = header.split(";").at(0) || "image/png";
  const rawExt = contentType.split("/").at(1) || "png";
  const ext = rawExt.replace("jpeg", "jpg").replace("+xml", "");

  const binaryStr = atob(base64Data);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  const key = `img:${prefix}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await env.SHOP_DATA.put(key, bytes.buffer, {
    metadata: { contentType },
  });

  return `/api/img/${key}`;
}

// Helper: Normalize Shop Settings with Safe Defaults
function normalizeShopSettings(rawSettings) {
  const s = rawSettings && typeof rawSettings === "object" ? rawSettings : {};
  const threshold = Number(s.freeShippingThreshold);
  const flatRate = Number(s.flatShippingRate);
  const pWidth = Number(s.printWidth);
  const pHeight = Number(s.printHeight);

  return {
    freeShippingThreshold: Number.isFinite(threshold) && threshold >= 0 ? threshold : 50,
    flatShippingRate: Number.isFinite(flatRate) && flatRate >= 0 ? flatRate : 6,
    announcements: Array.isArray(s.announcements)
      ? s.announcements
          .filter(a => a && typeof a.text === "string" && a.text.trim())
          .map(a => ({
            id: a.id || "ann-" + Math.random().toString(36).slice(2, 8),
            text: a.text.trim().slice(0, 160),
            active: a.active !== false,
          }))
      : [],
    vacationMode: Boolean(s.vacationMode),
    vacationMessage:
      typeof s.vacationMessage === "string" && s.vacationMessage.trim()
        ? s.vacationMessage.trim().slice(0, 240)
        : "We're taking a short boutique break! Checkout is temporarily paused—check back soon ",
    packingSlipNote:
      typeof s.packingSlipNote === "string" && s.packingSlipNote.trim()
        ? s.packingSlipNote.trim().slice(0, 500)
        : "Thank you so much for supporting North Country Cash Queen! Happy budgeting & cash stuffing! Follow along on YouTube & Instagram @Northcountrycashqueen",
    printPreset: ["letter", "half", "4x6", "custom"].includes(s.printPreset) ? s.printPreset : "letter",
    printWidth: Number.isFinite(pWidth) && pWidth >= 2 && pWidth <= 20 ? pWidth : 4,
    printHeight: Number.isFinite(pHeight) && pHeight >= 2 && pHeight <= 20 ? pHeight : 6,
    printShowLogo: s.printShowLogo !== false,
    printLogoUrl: typeof s.printLogoUrl === "string" && s.printLogoUrl.trim() ? s.printLogoUrl.trim() : "/queenclown-Photoroom.png",
    printShopTitle: typeof s.printShopTitle === "string" && s.printShopTitle.trim() ? s.printShopTitle.trim().slice(0, 80) : "North Country Cash Queen",
    printTagline: typeof s.printTagline === "string" ? s.printTagline.trim().slice(0, 120) : "Handmade Savings Challenges & Budgeting Goodies",
    printShowReturn: Boolean(s.printShowReturn),
    printReturnAddress: typeof s.printReturnAddress === "string" ? s.printReturnAddress.trim().slice(0, 240) : "",
    printSocialLine: typeof s.printSocialLine === "string" ? s.printSocialLine.trim().slice(0, 140) : "YouTube & IG: @Northcountrycashqueen",
    printFooterNote: typeof s.printFooterNote === "string" ? s.printFooterNote.trim().slice(0, 220) : "Thank you so much for supporting my small business!",
    printHidePrices: Boolean(s.printHidePrices),
    printAutoPack: Boolean(s.printAutoPack),
    siteTheme: typeof s.siteTheme === "string" ? s.siteTheme.trim().slice(0, 30) : "pink",
    bannerUrl: typeof s.bannerUrl === "string" && s.bannerUrl.trim() ? s.bannerUrl.trim() : "northcountrycashqueenbanner.jpg",
    welcomeText: typeof s.welcomeText === "string" && s.welcomeText.trim()
      ? s.welcomeText.trim().slice(0, 350)
      : "Welcome to North Country Cash Queen! Browse handmade savings challenges and budgeting goodies below. Click any product for a closer look and full details.",
    shopSectionTitle: typeof s.shopSectionTitle === "string" && s.shopSectionTitle.trim()
      ? s.shopSectionTitle.trim().slice(0, 80)
      : "Featured Goodies",
    reviewsSectionTitle: typeof s.reviewsSectionTitle === "string" && s.reviewsSectionTitle.trim()
      ? s.reviewsSectionTitle.trim().slice(0, 80)
      : "Customer Love & Reviews",
    loginGreetingName: typeof s.loginGreetingName === "string" && s.loginGreetingName.trim()
      ? s.loginGreetingName.trim().slice(0, 60)
      : "Cash Queen!",

    socialLinks: Array.isArray(s.socialLinks) && s.socialLinks.length > 0
      ? s.socialLinks
          .filter(l => l && typeof l.label === "string")
          .map(l => ({
            id: String(l.id || "").slice(0, 30),
            label: l.label.trim().slice(0, 30),
            url: typeof l.url === "string" ? l.url.trim().slice(0, 300) : "",
            enabled: l.enabled !== false,
            style: l.style === "yt" ? "yt" : "pill",
          }))
      : [
          { id: "soc-yt", label: "YouTube", url: "https://youtube.com", enabled: true, style: "yt" },
          { id: "soc-ig", label: "Instagram", url: "https://instagram.com", enabled: true, style: "pill" },
          { id: "soc-tt", label: "TikTok", url: "", enabled: false, style: "pill" },
          { id: "soc-etsy", label: "Etsy", url: "", enabled: false, style: "pill" },
          { id: "soc-kofi", label: "Ko-fi", url: "https://ko-fi.com", enabled: true, style: "pill" },
          { id: "soc-fb", label: "Facebook", url: "", enabled: false, style: "pill" },
          { id: "soc-pin", label: "Pinterest", url: "", enabled: false, style: "pill" },
        ],
    customColors: s.customColors && typeof s.customColors === "object"
      ? {
          bg: String(s.customColors.bg || "#fdf6f8").slice(0, 20),
          card: String(s.customColors.card || "#ffffff").slice(0, 20),
          primary: String(s.customColors.primary || "#d85a82").slice(0, 20),
          soft: String(s.customColors.soft || "#f8dce4").slice(0, 20),
          accent: String(s.customColors.accent || "#b76e79").slice(0, 20),
          text: String(s.customColors.text || "#3a2e32").slice(0, 20),
          muted: String(s.customColors.muted || "#7a666d").slice(0, 20),
        }
      : null,
    gamesSectionEnabled: s.gamesSectionEnabled !== false,
    funSectionTitle: typeof s.funSectionTitle === "string" && s.funSectionTitle.trim()
      ? s.funSectionTitle.trim().slice(0, 80)
      : "A Little Extra Fun",
    funSectionSubtitle: typeof s.funSectionSubtitle === "string" && s.funSectionSubtitle.trim()
      ? s.funSectionSubtitle.trim().slice(0, 160)
      : "Want a quick break while you browse? Play a mini-game!",
    arcadeTitle: typeof s.arcadeTitle === "string" && s.arcadeTitle.trim()
      ? s.arcadeTitle.trim().slice(0, 60)
      : "Cash Queen Arcade",
    miniGames: Array.isArray(s.miniGames) && s.miniGames.length > 0
      ? s.miniGames
          .filter(g => g && typeof g.label === "string" && typeof g.file === "string" && g.file.trim())
          .map(g => ({
            id: g.id || "game-" + Math.random().toString(36).slice(2, 8),
            label: g.label.trim().slice(0, 40),
            file: g.file.trim().slice(0, 120),
            width: Number.isFinite(Number(g.width)) ? Number(g.width) : 315,
            height: Number.isFinite(Number(g.height)) ? Number(g.height) : 435,
            enabled: g.enabled !== false,
            badge: typeof g.badge === "string" ? g.badge.trim().slice(0, 24) : "",
            builtIn: Boolean(g.builtIn),
          }))
      : [
          { id: "game-scratch", label: "Scratch", file: "scratch.html", width: 280, height: 220, enabled: true, badge: "", builtIn: true },
          { id: "game-cashcatch", label: "Cash Catch", file: "cashcatch.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
          { id: "game-queenmatch", label: "Queen Match", file: "queenmatch.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
          { id: "game-snoopy", label: "Snoopy", file: "Snoopy.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
          { id: "game-binder", label: "Binder Stacker", file: "BinderStacker.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
        ],
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // SERVE IMAGES FROM INDIVIDUAL KV KEYS (GET /api/img/<key>)
    if (url.pathname.startsWith("/api/img/") && request.method === "GET") {
      const key = decodeURIComponent(url.pathname.slice("/api/img/".length));
      if (!key || !key.startsWith("img:") || !env.SHOP_DATA) {
        return new Response("Not found", { status: 404 });
      }
      const { value, metadata } = await env.SHOP_DATA.getWithMetadata(key, { type: "arrayBuffer" });
      if (!value) {
        return new Response("Image not found", { status: 404 });
      }
      return new Response(value, {
        headers: {
          "Content-Type": metadata?.contentType || "image/png",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      });
    }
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
            "Cache-Control": "public, max-age=300",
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
          return new Response(JSON.stringify({
            products: null,
            approvedReviews: null,
            categories: [],
            shopSettings: normalizeShopSettings(null),
          }), {
            headers: { "Content-Type": "application/json" },
          });
        }
        const parsed = JSON.parse(raw);
        return new Response(JSON.stringify({
          products: parsed.products || [],
          approvedReviews: parsed.approvedReviews || [],
          categories: parsed.categories || [],
          shopSettings: normalizeShopSettings(parsed.shopSettings),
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
        const rawPhoto = typeof body.photo === "string" && body.photo.startsWith("data:image/") ? body.photo : "";

        if (!name || !comment) {
          return new Response(JSON.stringify({ error: "Please enter your name and comment." }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const photo = rawPhoto ? await uploadDataUrlToKV(env, rawPhoto, "review") : "";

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
        const body = await request.json().catch(() => ({}));
        const authorized = await isAdminAuthorized(request, env, body.password);

        if (!authorized) {
          if (body.password) await delayFail();
          return new Response(JSON.stringify({ error: "Incorrect password." }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = await env.SHOP_DATA.get("store_data");
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };

        const expiresAt = Date.now() + 4 * 60 * 60 * 1000;
        const token = await signAdminSession(env.ADMIN_PASSWORD, expiresAt);

        return new Response(JSON.stringify({
          products: data.products || [],
          approvedReviews: data.approvedReviews || [],
          pendingReviews: data.pendingReviews || [],
          categories: data.categories || [],
          shopSettings: normalizeShopSettings(data.shopSettings),
          recentOrders: Array.isArray(data.recentOrders) ? data.recentOrders : [],
          brenNote: data.brenNote || "",
        }), {
          headers: {
            "Content-Type": "application/json",
            "Set-Cookie": `nccq_session=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=14400`,
          },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 3B. ADMIN LOGOUT (POST /api/admin/logout)
    if (url.pathname === "/api/admin/logout" && request.method === "POST") {
      return new Response(JSON.stringify({ success: true }), {
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": "nccq_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
        },
      });
    }

    // 4. ADMIN SAVE & PUBLISH LIVE (POST /api/admin/save)
    if (url.pathname === "/api/admin/save" && request.method === "POST") {
      try {
        const body = await request.json();
        const authorized = await isAdminAuthorized(request, env, body.password);

        if (!authorized) {
          if (body.password) await delayFail();
          return new Response(JSON.stringify({ error: "Session expired or incorrect password." }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        const cleanProducts = Array.isArray(body.products) ? await Promise.all(body.products.map(async (p) => {
          const updated = { ...p };
          if (typeof updated.image === "string" && updated.image.startsWith("data:image/")) {
            updated.image = await uploadDataUrlToKV(env, updated.image, "prod");
          }
          if (typeof updated.img === "string" && updated.img.startsWith("data:image/")) {
            updated.img = await uploadDataUrlToKV(env, updated.img, "prod");
          }
          if (Array.isArray(updated.images)) {
            updated.images = await Promise.all(updated.images.map(src => uploadDataUrlToKV(env, src, "prod")));
          }
          return updated;
        })) : [];

        const cleanApproved = Array.isArray(body.approvedReviews) ? await Promise.all(body.approvedReviews.map(async (r) => ({
          ...r,
          photo: r.photo ? await uploadDataUrlToKV(env, r.photo, "review") : "",
        }))) : [];

        const cleanPending = Array.isArray(body.pendingReviews) ? await Promise.all(body.pendingReviews.map(async (r) => ({
          ...r,
          photo: r.photo ? await uploadDataUrlToKV(env, r.photo, "review") : "",
        }))) : [];

        const existingRaw = await env.SHOP_DATA.get("store_data");
        const existingData = existingRaw ? JSON.parse(existingRaw) : {};

        const approvedIds = new Set(cleanApproved.map(r => r.id));
        const adminPendingIds = new Set(cleanPending.map(r => r.id));
        const fiveMinsAgo = Date.now() - 5 * 60 * 1000;
        const brandNewReviews = (existingData.pendingReviews || []).filter(r => {
          if (approvedIds.has(r.id) || adminPendingIds.has(r.id)) return false;
          const submittedTime = r.submittedAt ? new Date(r.submittedAt).getTime() : 0;
          return submittedTime > fiveMinsAgo;
        });

        // Merge recentOrders so orders placed while the editor was open aren't lost
        const incomingOrders = Array.isArray(body.recentOrders) ? body.recentOrders : [];
        const incomingOrderMap = new Map(incomingOrders.map(o => [o.id, o]));
        const existingOrders = Array.isArray(existingData.recentOrders) ? existingData.recentOrders : [];
        const brandNewOrders = existingOrders.filter(o => !incomingOrderMap.has(o.id));
        const mergedRecentOrders = [...brandNewOrders, ...incomingOrders].slice(0, 1000);


       const incomingSettings = normalizeShopSettings(body.shopSettings);
        if (incomingSettings.printLogoUrl.startsWith("data:image/")) {
          incomingSettings.printLogoUrl = await uploadDataUrlToKV(env, incomingSettings.printLogoUrl, "logo");
        }
        if (incomingSettings.bannerUrl.startsWith("data:image/")) {
          incomingSettings.bannerUrl = await uploadDataUrlToKV(env, incomingSettings.bannerUrl, "banner");
        }

        const toSave = {
          products: cleanProducts,
          approvedReviews: cleanApproved,
          pendingReviews: [...brandNewReviews, ...cleanPending],
          categories: Array.isArray(body.categories) ? body.categories : [],
          shopSettings: incomingSettings,
          recentOrders: mergedRecentOrders,
          processedOrders: Array.isArray(existingData.processedOrders) ? existingData.processedOrders : [],
          brenNote: existingData.brenNote || "",
        };

        // Helper to collect all /api/img/<key> references in a store object
        const collectImgKeys = (obj) => {
          const keys = new Set();
          const scan = (val) => {
            if (typeof val === "string" && val.startsWith("/api/img/")) {
              keys.add(decodeURIComponent(val.slice("/api/img/".length)));
            } else if (Array.isArray(val)) {
              val.forEach(scan);
            } else if (val && typeof val === "object") {
              Object.values(val).forEach(scan);
            }
          };
          scan(obj);
          return keys;
        };

        const oldKeys = collectImgKeys(existingData);
        const newKeys = collectImgKeys(toSave);
        const orphanedKeys = [...oldKeys].filter(k => k.startsWith("img:") && !newKeys.has(k));

        await env.SHOP_DATA.put("store_data", JSON.stringify(toSave));
        if (orphanedKeys.length > 0) {
          await Promise.all(orphanedKeys.map(k => env.SHOP_DATA.delete(k)));
        }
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

    // 4B. SAVE SECRET BREN NOTE (POST /api/admin/save-note)
    if (url.pathname === "/api/admin/save-note" && request.method === "POST") {
      try {
        const body = await request.json();
          if (!env.BREN_NOTE_PASSWORD || body.notePassword !== env.BREN_NOTE_PASSWORD) {
          await delayFail();
          return new Response(JSON.stringify({ error: "Wrong password!" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = await env.SHOP_DATA.get("store_data");
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };
        data.brenNote = String(body.note || "").trim().slice(0, 2000);

                await env.SHOP_DATA.put("store_data", JSON.stringify(data));
        return new Response(JSON.stringify({ success: true, brenNote: data.brenNote }), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 4C. DEV ADD NEW MINI-GAME (POST /api/admin/add-game)
    if (url.pathname === "/api/admin/add-game" && request.method === "POST") {
      try {
        const body = await request.json();
        if (!env.BREN_NOTE_PASSWORD || body.devPassword !== env.BREN_NOTE_PASSWORD) {
          await delayFail();
          return new Response(JSON.stringify({ error: "Wrong dev password!" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        const label = String(body.label || "").trim().slice(0, 40);
        const file = String(body.file || "").trim().slice(0, 120);
        const badge = String(body.badge || "").trim().slice(0, 24);
        const width = Math.min(800, Math.max(200, Number(body.width) || 315));
        const height = Math.min(800, Math.max(200, Number(body.height) || 435));

        if (!label || !file || !/^[a-zA-Z0-9._/-]+\.html$/i.test(file)) {
          return new Response(JSON.stringify({ error: "Enter a game name and valid .html filename (e.g. xmas.html)." }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const raw = await env.SHOP_DATA.get("store_data");
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };
        const settings = normalizeShopSettings(data.shopSettings);

        const newGame = {
          id: "game-" + Date.now(),
          label,
          file,
          width,
          height,
          enabled: true,
          badge,
          builtIn: false,
        };

        settings.miniGames.push(newGame);
        data.shopSettings = settings;
        await env.SHOP_DATA.put("store_data", JSON.stringify(data));

        return new Response(JSON.stringify({ success: true, miniGames: settings.miniGames }), {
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
        const shopSettings = normalizeShopSettings(storeData.shopSettings);

        if (shopSettings.vacationMode) {
          return new Response(JSON.stringify({
            error: shopSettings.vacationMessage || "The shop is currently on a short break. Checkout is paused!",
          }), {
            status: 400,
            headers: { "Content-Type": "application/json" },
          });
        }

        const catalog = storeData.products || [];

        const mergedMap = new Map();
        for (const item of items) {
          const qty = Number(item.qty ?? item.quantity ?? 1);
          if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
            return new Response(JSON.stringify({ error: "Invalid item quantity." }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }

         const official = catalog.find(p => p.id === item.id || p.name === item.name);
          if (!official) {
            return new Response(JSON.stringify({ error: "Product \"" + (item.name || "Unknown") + "\" not found." }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }

          if ((official.category || "").trim().toUpperCase() === "HIDE") {
            return new Response(JSON.stringify({ error: "Product \"" + official.name + "\" is currently unavailable." }), {
              status: 400,
              headers: { "Content-Type": "application/json" },
            });
          }

          const existing = mergedMap.get(official.id);
          mergedMap.set(official.id, { official, qty: (existing ? existing.qty : 0) + qty });
        }

        let subtotal = 0;
        const purchasedSummary = [];
        const zeroIdx = 0;
        const params = new URLSearchParams();
        params.append("mode", "payment");
        params.append("success_url", url.origin + "/?success=true&session_id={CHECKOUT_SESSION_ID}");
        params.append("cancel_url", url.origin + "/");
        params.append("shipping_address_collection[allowed_countries][" + zeroIdx + "]", "US");
        params.append("custom_fields[0][key]", "order_note");
        params.append("custom_fields[0][label][type]", "custom");
        params.append("custom_fields[0][label][custom]", "Order / Gift Note (Optional)");
        params.append("custom_fields[0][type]", "text");
        params.append("custom_fields[0][optional]", "true");

        let idx = 0;
        for (const { official, qty } of mergedMap.values()) {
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
          subtotal += price * qty;
          purchasedSummary.push({ id: official.id, name: official.name, qty });

          params.append("line_items[" + idx + "][price_data][currency]", "usd");
          params.append("line_items[" + idx + "][price_data][product_data][name]", official.name);
          params.append("line_items[" + idx + "][price_data][unit_amount]", String(Math.round(price * 100)));
          params.append("line_items[" + idx + "][quantity]", String(qty));
          idx++;
        }

        params.append("metadata[purchased_items]", JSON.stringify(purchasedSummary));

        const freeThreshold = shopSettings.freeShippingThreshold;
        const flatRateCents = Math.round(shopSettings.flatShippingRate * 100);
        const qualifiesFree = subtotal >= freeThreshold;
        const shippingAmount = qualifiesFree ? 0 : flatRateCents;
        const shippingLabel = qualifiesFree
          ? (freeThreshold === 0 ? "Free Standard USA Shipping" : `Free Standard Shipping ($${freeThreshold.toFixed(2)}+ Order)`)
          : "Standard USA Shipping";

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

    // 6A. CONFIRM ORDER & SUBTRACT STOCK ON RETURN (POST /api/confirm-order)
    if (url.pathname === "/api/confirm-order" && request.method === "POST") {
      try {
        const { sessionId } = await request.json();
        if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
          return new Response(JSON.stringify({ error: "Invalid session ID" }), {
            status: 400,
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
        const result = await deductStockOnce(env, session);
        return new Response(JSON.stringify(result), {
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 6B. STRIPE WEBHOOK (POST /api/stripe-webhook)
    if (url.pathname === "/api/stripe-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sig = request.headers.get("stripe-signature");
        const isValid = await verifyStripeSignature(rawBody, sig, env.STRIPE_WEBHOOK_SECRET);

        if (!isValid) {
          return new Response("Invalid signature", { status: 400 });
        }

        const event = JSON.parse(rawBody);
        if (event.type === "checkout.session.completed") {
          await deductStockOnce(env, event.data.object);
        }

        return new Response(JSON.stringify({ received: true }), {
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
