const delayFail = () => new Promise(r => setTimeout(r, 900));

const RESERVED_SLUGS = new Set([
  "api", "admin", "signup", "login", "landing", "assets", "static",
  "s", "checkout", "webhook", "billing", "stripe", "support", "help"
]);

function isValidSlug(slug) {
  return typeof slug === "string" && /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/.test(slug) && !RESERVED_SLUGS.has(slug);
}

// Helper: Salt + SHA-256 Hash Password (Web Crypto)
async function hashPassword(password, saltHex) {
  const salt = saltHex || Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(b => b.toString(16).padStart(2, "0")).join("");
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`${salt}:${password}`));
  const hashHex = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
  return `${salt}:${hashHex}`;
}

async function verifyPassword(password, storedHash) {
  if (!password || !storedHash || !storedHash.includes(":")) return false;
  const [salt] = storedHash.split(":");
  const computed = await hashPassword(password, salt);
  return computed === storedHash;
}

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

// Helper: Create & Verify Store-Scoped HttpOnly Admin Session Cookie (valid for 4 hours)
async function signAdminSession(signingKey, slug, expiresAt) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(signingKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(`store-admin:${slug}:${expiresAt}`));
  const hex = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
  return `${expiresAt}.${hex}`;
}

async function isStoreAdminAuthorized(request, env, slug, meta, bodyPassword) {
  if (!meta || !meta.passwordHash) return false;
  const signingSecret = env.SESSION_SECRET || env.ADMIN_PASSWORD || meta.passwordHash;

  if (bodyPassword && await verifyPassword(bodyPassword, meta.passwordHash)) {
    return true;
  }

  const cookieHeader = request.headers.get("Cookie") || "";
  const cookieName = `bd_session_${slug}`;
  const regex = new RegExp(`(?:^|;\\s*)${cookieName}=([^;]+)`);
  const match = cookieHeader.match(regex);
  if (!match) return false;

  const [expStr, sig] = match[1].split(".");
  const exp = Number(expStr);
  if (!exp || Date.now() > exp || !sig) return false;

  const expected = await signAdminSession(signingSecret, slug, exp);
  return `${expStr}.${sig}` === expected;
}

// Helper: Check if Store Trial or $30/mo Subscription is Active
function isStorePlanActive(meta) {
  if (!meta) return false;
  if (meta.planStatus === "active") return true;
  if (meta.planStatus === "trialing" && Number(meta.trialEndsAt) > Date.now()) return true;
  return false;
}

// Helper: Deduct Stock & Record Order Summary Once Per Paid Session (Multi-Tenant)
async function deductStockOnce(env, slug, session) {
  if (!slug || session.payment_status !== "paid" || !session.metadata?.purchased_items) {
    return { updated: false };
  }

  const dataKey = `store:${slug}:data`;
  const raw = env.SHOP_DATA ? await env.SHOP_DATA.get(dataKey) : null;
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

  await env.SHOP_DATA.put(dataKey, JSON.stringify(storeData));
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

// Helper: Normalize Shop Settings with Clean Neutral Defaults for Any Store
function normalizeShopSettings(rawSettings, fallbackStoreName = "My Boutique") {
  const s = rawSettings && typeof rawSettings === "object" ? rawSettings : {};
  const threshold = Number(s.freeShippingThreshold);
  const flatRate = Number(s.flatShippingRate);
  const pWidth = Number(s.printWidth);
  const pHeight = Number(s.printHeight);

  const storeTitle = typeof s.storeName === "string" && s.storeName.trim()
    ? s.storeName.trim().slice(0, 80)
    : fallbackStoreName;

  return {
    storeName: storeTitle,
    contactEmail: typeof s.contactEmail === "string" ? s.contactEmail.trim().slice(0, 140) : "",
    youtubeChannelId: typeof s.youtubeChannelId === "string" ? s.youtubeChannelId.trim().slice(0, 60) : "",
    shippingCountry: typeof s.shippingCountry === "string" && s.shippingCountry.trim() ? s.shippingCountry.trim().toUpperCase().slice(0, 2) : "US",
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
        : "We're taking a short boutique break! Checkout is temporarily paused—check back soon.",
    packingSlipNote:
      typeof s.packingSlipNote === "string" && s.packingSlipNote.trim()
        ? s.packingSlipNote.trim().slice(0, 500)
        : `Thank you so much for supporting ${storeTitle}!`,
    printPreset: ["letter", "half", "4x6", "custom"].includes(s.printPreset) ? s.printPreset : "letter",
    printWidth: Number.isFinite(pWidth) && pWidth >= 2 && pWidth <= 20 ? pWidth : 4,
    printHeight: Number.isFinite(pHeight) && pHeight >= 2 && pHeight <= 20 ? pHeight : 6,
    printShowLogo: s.printShowLogo !== false,
    printLogoUrl: typeof s.printLogoUrl === "string" && s.printLogoUrl.trim() ? s.printLogoUrl.trim() : "",
    printShopTitle: typeof s.printShopTitle === "string" && s.printShopTitle.trim() ? s.printShopTitle.trim().slice(0, 80) : storeTitle,
    printTagline: typeof s.printTagline === "string" ? s.printTagline.trim().slice(0, 120) : "Handmade & Curated Goodies",
    printShowReturn: Boolean(s.printShowReturn),
    printReturnAddress: typeof s.printReturnAddress === "string" ? s.printReturnAddress.trim().slice(0, 240) : "",
    printSocialLine: typeof s.printSocialLine === "string" ? s.printSocialLine.trim().slice(0, 140) : "",
    printFooterNote: typeof s.printFooterNote === "string" ? s.printFooterNote.trim().slice(0, 220) : "Thank you so much for supporting my small business!",
    printHidePrices: Boolean(s.printHidePrices),
    printAutoPack: Boolean(s.printAutoPack),
    siteTheme: typeof s.siteTheme === "string" ? s.siteTheme.trim().slice(0, 30) : "pink",
    bannerUrl: typeof s.bannerUrl === "string" && s.bannerUrl.trim() ? s.bannerUrl.trim() : "",
    welcomeText: typeof s.welcomeText === "string" && s.welcomeText.trim()
      ? s.welcomeText.trim().slice(0, 350)
      : `Welcome to ${storeTitle}! Browse our latest handmade goodies below. Click any product for a closer look and full details.`,
    shopSectionTitle: typeof s.shopSectionTitle === "string" && s.shopSectionTitle.trim()
      ? s.shopSectionTitle.trim().slice(0, 80)
      : "Featured Goodies",
    reviewsSectionTitle: typeof s.reviewsSectionTitle === "string" && s.reviewsSectionTitle.trim()
      ? s.reviewsSectionTitle.trim().slice(0, 80)
      : "Customer Love & Reviews",
    loginGreetingName: typeof s.loginGreetingName === "string" && s.loginGreetingName.trim()
      ? s.loginGreetingName.trim().slice(0, 60)
      : "Boutique Owner!",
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
          { id: "soc-yt", label: "YouTube", url: "", enabled: false, style: "yt" },
          { id: "soc-ig", label: "Instagram", url: "", enabled: false, style: "pill" },
          { id: "soc-tt", label: "TikTok", url: "", enabled: false, style: "pill" },
          { id: "soc-etsy", label: "Etsy", url: "", enabled: false, style: "pill" },
          { id: "soc-kofi", label: "Ko-fi", url: "", enabled: false, style: "pill" },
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
      : "Boutique Arcade",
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
          { id: "game-scratch", label: "Scratch", file: "/scratch.html", width: 280, height: 220, enabled: true, badge: "", builtIn: true },
          { id: "game-cashcatch", label: "Cash Catch", file: "/cashcatch.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
          { id: "game-queenmatch", label: "Queen Match", file: "/queenmatch.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
          { id: "game-snoopy", label: "Snoopy", file: "/Snoopy.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
          { id: "game-binder", label: "Binder Stacker", file: "/BinderStacker.html", width: 315, height: 435, enabled: true, badge: "", builtIn: true },
        ],
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const jsonHeaders = { "Content-Type": "application/json" };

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

    // =========================================================================
    // A. PLATFORM SIGNUP & 14-DAY FREE TRIAL CREATION (POST /api/signup)
    // =========================================================================
    if (url.pathname === "/api/signup" && request.method === "POST") {
      try {
        const body = await request.json();
        const storeName = String(body.storeName || "").trim().slice(0, 80);
        const slug = String(body.slug || "").trim().toLowerCase();
        const email = String(body.email || "").trim().toLowerCase().slice(0, 140);
        const password = String(body.password || "");

        if (!storeName || !email || !email.includes("@")) {
          return new Response(JSON.stringify({ error: "Please enter a store name and valid email." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }
        if (!isValidSlug(slug)) {
          return new Response(JSON.stringify({
            error: "Store URL must be 3-40 lowercase letters, numbers, or hyphens (e.g. my-boutique)."
          }), {
            status: 400,
            headers: jsonHeaders,
          });
        }
        if (password.length < 6) {
          return new Response(JSON.stringify({ error: "Password must be at least 6 characters." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        const metaKey = `store:${slug}:meta`;
        const existingMeta = await env.SHOP_DATA.get(metaKey);
        if (existingMeta) {
          return new Response(JSON.stringify({ error: "That store URL is already taken. Try another!" }), {
            status: 409,
            headers: jsonHeaders,
          });
        }

        const passwordHash = await hashPassword(password);
        const trialDays = 14;
        const trialEndsAt = Date.now() + trialDays * 24 * 60 * 60 * 1000;

                const rawCountry = String(body.country || "US").trim().toUpperCase();
        const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "US";

        const meta = {
          slug,
          storeName,
          ownerEmail: email,
          country,
          passwordHash,
          planStatus: "trialing",
          trialEndsAt,
          stripeCustomerId: "",
          stripeSubscriptionId: "",
          stripeAccountId: "",
          stripeChargesEnabled: false,
          createdAt: new Date().toISOString(),
        };

        const initialData = {
          products: [],
          approvedReviews: [],
          pendingReviews: [],
          categories: [],
          shopSettings: normalizeShopSettings({
            storeName,
            contactEmail: email,
            shippingCountry: country,
            printShopTitle: storeName,
            loginGreetingName: storeName + "!",
          }, storeName),
          recentOrders: [],
          processedOrders: [],
        };

        await Promise.all([
          env.SHOP_DATA.put(metaKey, JSON.stringify(meta)),
          env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(initialData)),
        ]);

        const signingSecret = env.SESSION_SECRET || env.ADMIN_PASSWORD || passwordHash;
        const expiresAt = Date.now() + 4 * 60 * 60 * 1000;
        const token = await signAdminSession(signingSecret, slug, expiresAt);

        return new Response(JSON.stringify({
          success: true,
          slug,
          redirectUrl: `/s/${slug}#admin`,
        }), {
          headers: {
            ...jsonHeaders,
            "Set-Cookie": `bd_session_${slug}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=14400`,
          },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 500,
          headers: jsonHeaders,
        });
      }
    }

    // =========================================================================
    // B. PLATFORM BILLING WEBHOOK ($30/mo SaaS Subscriptions) (POST /api/billing-webhook)
    // =========================================================================
    if (url.pathname === "/api/billing-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sig = request.headers.get("stripe-signature");
        const isValid = await verifyStripeSignature(rawBody, sig, env.STRIPE_WEBHOOK_SECRET);
        if (!isValid) {
          return new Response("Invalid signature", { status: 400 });
        }

        const event = JSON.parse(rawBody);
        const obj = event.data?.object || {};
        const targetSlug = obj.metadata?.store_slug;

        if (targetSlug) {
          const metaKey = `store:${targetSlug}:meta`;
          const rawMeta = await env.SHOP_DATA.get(metaKey);
          if (rawMeta) {
            const meta = JSON.parse(rawMeta);
            if (event.type === "checkout.session.completed" && obj.mode === "subscription") {
              meta.planStatus = "active";
              meta.stripeCustomerId = obj.customer || meta.stripeCustomerId;
              meta.stripeSubscriptionId = obj.subscription || meta.stripeSubscriptionId;
              await env.SHOP_DATA.put(metaKey, JSON.stringify(meta));
            } else if (event.type === "customer.subscription.updated") {
              meta.planStatus = obj.status === "active" || obj.status === "trialing" ? "active" : obj.status;
              await env.SHOP_DATA.put(metaKey, JSON.stringify(meta));
            } else if (event.type === "customer.subscription.deleted") {
              meta.planStatus = "canceled";
              await env.SHOP_DATA.put(metaKey, JSON.stringify(meta));
            }
          }
        }

        return new Response(JSON.stringify({ received: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // C. EXTRACT STORE SLUG FOR ALL TENANT ROUTES (/s/<slug>...)
    // =========================================================================
    const storeMatch = url.pathname.match(/^\/s\/([a-z0-9-]+)(\/.*)?$/);
    const slug = storeMatch ? storeMatch[1] : null;
    const subPath = storeMatch ? (storeMatch[2] || "/") : url.pathname;

    const loadStoreMeta = async (targetSlug) => {
      if (!targetSlug || !env.SHOP_DATA) return null;
      const raw = await env.SHOP_DATA.get(`store:${targetSlug}:meta`);
      return raw ? JSON.parse(raw) : null;
    };

    // 0. LATEST YOUTUBE COMMENTS (GET /s/<slug>/api/comments)
    if (slug && subPath === "/api/comments" && request.method === "GET") {
      const raw = env.SHOP_DATA ? await env.SHOP_DATA.get(`store:${slug}:data`) : null;
      const parsed = raw ? JSON.parse(raw) : {};
      const CHANNEL_ID = parsed.shopSettings?.youtubeChannelId || "";

      if (!CHANNEL_ID || !env.YOUTUBE_API_KEY) {
        return new Response(JSON.stringify({ videoId: "", comments: [] }), { headers: jsonHeaders });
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
            headers: jsonHeaders,
          });
        }

        const firstItem = Array.isArray(plData.items) ? plData.items.at(0) : null;
        const videoId = firstItem?.snippet?.resourceId?.videoId;
        if (!videoId) {
          return new Response(JSON.stringify({ videoId: "", comments: [] }), { headers: jsonHeaders });
        }

        const commentsUrl = atob("aHR0cHM6Ly93d3cuZ29vZ2xlYXBpcy5jb20veW91dHViZS92My9jb21tZW50VGhyZWFkcz9wYXJ0PXNuaXBwZXQmdmlkZW9JZD0=") + videoId + "&maxResults=20&order=time&textFormat=plainText&key=" + env.YOUTUBE_API_KEY;
        const cRes = await fetch(commentsUrl);
        const cData = await cRes.json();

        if (!cRes.ok) {
          return new Response(JSON.stringify({ videoId, comments: [], error: cData.error?.message }), { headers: jsonHeaders });
        }

        const comments = (cData.items || [])
          .sort((a, b) => new Date(b.snippet.topLevelComment.snippet.publishedAt).getTime() - new Date(a.snippet.topLevelComment.snippet.publishedAt).getTime())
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
          headers: { ...jsonHeaders, "Cache-Control": "public, max-age=300" },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // 1. PUBLIC STORE DATA (GET /s/<slug>/api/store)
    if (slug && subPath === "/api/store" && request.method === "GET") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found" }), { status: 404, headers: jsonHeaders });
        }

        const raw = env.SHOP_DATA ? await env.SHOP_DATA.get(`store:${slug}:data`) : null;
        const parsed = raw ? JSON.parse(raw) : {};
        return new Response(JSON.stringify({
          storeName: meta.storeName,
          planActive: isStorePlanActive(meta),
          stripeReady: Boolean(meta.stripeAccountId),
          products: parsed.products || [],
          approvedReviews: parsed.approvedReviews || [],
          categories: parsed.categories || [],
          shopSettings: normalizeShopSettings(parsed.shopSettings, meta.storeName),
        }), {
          headers: jsonHeaders,
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // 2. CUSTOMER SUBMITS A REVIEW FOR APPROVAL (POST /s/<slug>/api/review)
    if (slug && subPath === "/api/review" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }

        const body = await request.json();

        if (!body.turnstileToken) {
          return new Response(JSON.stringify({ error: "Please complete the security check." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        const verifyForm = new FormData();
        verifyForm.append("secret", env.TURNSTILE_SECRET_KEY);
        verifyForm.append("response", body.turnstileToken);
        verifyForm.append("remoteip", request.headers.get("CF-Connecting-IP") || "");

        const tsUrl = atob("aHR0cHM6Ly9jaGFsbGVuZ2VzLmNsb3VkZmxhcmUuY29tL3R1cm5zdGlsZS92MC9zaXRldmVyaWZ5");
        const tsRes = await fetch(tsUrl, { method: "POST", body: verifyForm });
        const tsOutcome = await tsRes.json();

        if (!tsOutcome.success) {
          return new Response(JSON.stringify({ error: "Spam verification failed. Please refresh and try again." }), {
            status: 403,
            headers: jsonHeaders,
          });
        }

        const name = String(body.name || "").trim().slice(0, 80);
        const stars = Math.min(5, Math.max(1, Number(body.stars) || 5));
        const comment = String(body.comment || "").trim().slice(0, 1000);
        const rawPhoto = typeof body.photo === "string" && body.photo.startsWith("data:image/") ? body.photo : "";

        if (!name || !comment) {
          return new Response(JSON.stringify({ error: "Please enter your name and comment." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        const photo = rawPhoto ? await uploadDataUrlToKV(env, rawPhoto, `${slug}-rev`) : "";

        const dataKey = `store:${slug}:data`;
        const raw = await env.SHOP_DATA.get(dataKey);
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

        await env.SHOP_DATA.put(dataKey, JSON.stringify(data));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // 3. ADMIN LOAD (POST /s/<slug>/api/admin/load)
    if (slug && subPath === "/api/admin/load" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }

        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);

        if (!authorized) {
          if (body.password) await delayFail();
          return new Response(JSON.stringify({ error: "Incorrect password." }), {
            status: 401,
            headers: jsonHeaders,
          });
        }

                if (meta.stripeAccountId && !meta.stripeChargesEnabled && env.STRIPE_SECRET_KEY) {
          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const acctCheck = await fetch(`https://${stripeHost}/v2/core/accounts/${encodeURIComponent(meta.stripeAccountId)}?include[]=configuration.merchant`, {
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Stripe-Version": "2026-11-18.endive",
            },
          });
          if (acctCheck.ok) {
            const acctData = await acctCheck.json();
            const cardStatus = acctData.configuration?.merchant?.capabilities?.card_payments?.status;
            if (cardStatus === "active") {
              meta.stripeChargesEnabled = true;
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
            }
          }
        }

        const signingSecret = env.SESSION_SECRET || env.ADMIN_PASSWORD || meta.passwordHash;
        const expiresAt = Date.now() + 4 * 60 * 60 * 1000;
        const token = await signAdminSession(signingSecret, slug, expiresAt);

        const daysLeft = meta.planStatus === "trialing"
          ? Math.max(0, Math.ceil((Number(meta.trialEndsAt) - Date.now()) / (24 * 60 * 60 * 1000)))
          : 0;

        return new Response(JSON.stringify({
          products: data.products || [],
          approvedReviews: data.approvedReviews || [],
          pendingReviews: data.pendingReviews || [],
          categories: data.categories || [],
          shopSettings: normalizeShopSettings(data.shopSettings, meta.storeName),
          recentOrders: Array.isArray(data.recentOrders) ? data.recentOrders : [],
          billing: {
            planStatus: meta.planStatus,
            planActive: isStorePlanActive(meta),
            trialEndsAt: meta.trialEndsAt,
            trialDaysLeft: daysLeft,
            stripeConnected: Boolean(meta.stripeAccountId),
            stripeChargesEnabled: Boolean(meta.stripeChargesEnabled),
          },
        }), {
          headers: {
            ...jsonHeaders,
            "Set-Cookie": `bd_session_${slug}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=14400`,
          },
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // 3B. ADMIN LOGOUT (POST /s/<slug>/api/admin/logout)
    if (slug && subPath === "/api/admin/logout" && request.method === "POST") {
      return new Response(JSON.stringify({ success: true }), {
        headers: {
          ...jsonHeaders,
          "Set-Cookie": `bd_session_${slug}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
        },
      });
    }

    // 4. ADMIN SAVE & PUBLISH LIVE (POST /s/<slug>/api/admin/save)
    if (slug && subPath === "/api/admin/save" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }

        const body = await request.json();
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);

        if (!authorized) {
          if (body.password) await delayFail();
          return new Response(JSON.stringify({ error: "Session expired or incorrect password." }), {
            status: 401,
            headers: jsonHeaders,
          });
        }

        if (!isStorePlanActive(meta)) {
          return new Response(JSON.stringify({
            error: "Your 14-day free trial has ended. Subscribe for $30/month to publish live changes!",
            requiresSubscription: true,
          }), {
            status: 402,
            headers: jsonHeaders,
          });
        }

        const cleanProducts = Array.isArray(body.products) ? await Promise.all(body.products.map(async (p) => {
          const updated = { ...p };
          if (typeof updated.image === "string" && updated.image.startsWith("data:image/")) {
            updated.image = await uploadDataUrlToKV(env, updated.image, `${slug}-prod`);
          }
          if (typeof updated.img === "string" && updated.img.startsWith("data:image/")) {
            updated.img = await uploadDataUrlToKV(env, updated.img, `${slug}-prod`);
          }
          if (Array.isArray(updated.images)) {
            updated.images = await Promise.all(updated.images.map(src => uploadDataUrlToKV(env, src, `${slug}-prod`)));
          }
          return updated;
        })) : [];

        const cleanApproved = Array.isArray(body.approvedReviews) ? await Promise.all(body.approvedReviews.map(async (r) => ({
          ...r,
          photo: r.photo ? await uploadDataUrlToKV(env, r.photo, `${slug}-rev`) : "",
        }))) : [];

        const cleanPending = Array.isArray(body.pendingReviews) ? await Promise.all(body.pendingReviews.map(async (r) => ({
          ...r,
          photo: r.photo ? await uploadDataUrlToKV(env, r.photo, `${slug}-rev`) : "",
        }))) : [];

        const dataKey = `store:${slug}:data`;
        const existingRaw = await env.SHOP_DATA.get(dataKey);
        const existingData = existingRaw ? JSON.parse(existingRaw) : {};

        const approvedIds = new Set(cleanApproved.map(r => r.id));
        const adminPendingIds = new Set(cleanPending.map(r => r.id));
        const fiveMinsAgo = Date.now() - 5 * 60 * 1000;
        const brandNewReviews = (existingData.pendingReviews || []).filter(r => {
          if (approvedIds.has(r.id) || adminPendingIds.has(r.id)) return false;
          const submittedTime = r.submittedAt ? new Date(r.submittedAt).getTime() : 0;
          return submittedTime > fiveMinsAgo;
        });

        const incomingOrders = Array.isArray(body.recentOrders) ? body.recentOrders : [];
        const incomingOrderMap = new Map(incomingOrders.map(o => [o.id, o]));
        const existingOrders = Array.isArray(existingData.recentOrders) ? existingData.recentOrders : [];
        const brandNewOrders = existingOrders.filter(o => !incomingOrderMap.has(o.id));
        const mergedRecentOrders = [...brandNewOrders, ...incomingOrders].slice(0, 1000);

        const incomingSettings = normalizeShopSettings(body.shopSettings, meta.storeName);
        if (incomingSettings.printLogoUrl.startsWith("data:image/")) {
          incomingSettings.printLogoUrl = await uploadDataUrlToKV(env, incomingSettings.printLogoUrl, `${slug}-logo`);
        }
        if (incomingSettings.bannerUrl.startsWith("data:image/")) {
          incomingSettings.bannerUrl = await uploadDataUrlToKV(env, incomingSettings.bannerUrl, `${slug}-banner`);
        }

        if (incomingSettings.storeName && incomingSettings.storeName !== meta.storeName) {
          meta.storeName = incomingSettings.storeName;
          await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        }

        const toSave = {
          products: cleanProducts,
          approvedReviews: cleanApproved,
          pendingReviews: [...brandNewReviews, ...cleanPending],
          categories: Array.isArray(body.categories) ? body.categories : [],
          shopSettings: incomingSettings,
          recentOrders: mergedRecentOrders,
          processedOrders: Array.isArray(existingData.processedOrders) ? existingData.processedOrders : [],
        };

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

        await env.SHOP_DATA.put(dataKey, JSON.stringify(toSave));
        if (orphanedKeys.length > 0) {
          await Promise.all(orphanedKeys.map(k => env.SHOP_DATA.delete(k)));
        }

        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // D. STRIPE CONNECT EXPRESS ONBOARDING (ACCOUNTS V2) (POST /s/<slug>/api/stripe/connect)
    // =========================================================================
    if (slug && subPath === "/api/stripe/connect" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }

        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        let accountId = meta.stripeAccountId;

        if (!accountId) {
          const acctRes = await fetch(`https://${stripeHost}/v2/core/accounts`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/json",
              "Stripe-Version": "2026-11-18.endive",
            },
               body: JSON.stringify({
              contact_email: meta.ownerEmail,
              display_name: meta.storeName,
              identity: {
                country: (meta.country || "US").toLowerCase(),
              },
              dashboard: "express",
              defaults: {
                responsibilities: {
                  fees_collector: "stripe",
                  losses_collector: "stripe",
                },
              },
              configuration: {
                merchant: {
                  capabilities: {
                    card_payments: { requested: true },
                  },
                },
              },
              metadata: { store_slug: slug },
            }),
          });
          const acct = await acctRes.json();
          if (!acctRes.ok) {
            return new Response(JSON.stringify({ error: acct.error?.message || "Failed to create Stripe Connect account." }), {
              status: 400,
              headers: jsonHeaders,
            });
          }
          accountId = acct.id;
          meta.stripeAccountId = accountId;
          await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        }

        const linkParams = new URLSearchParams();
        linkParams.append("account", accountId);
        linkParams.append("refresh_url", `${url.origin}/s/${slug}#admin`);
        linkParams.append("return_url", `${url.origin}/s/${slug}?stripe_connected=true#admin`);
        linkParams.append("type", "account_onboarding");

        const linkRes = await fetch(`https://${stripeHost}/v1/account_links`, {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: linkParams.toString(),
        });
        const link = await linkRes.json();
        if (!linkRes.ok) {
          return new Response(JSON.stringify({ error: link.error?.message || "Failed to create onboarding link." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        return new Response(JSON.stringify({ url: link.url }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // E. $30/MO SAAS SUBSCRIPTION CHECKOUT (POST /s/<slug>/api/subscribe)
    // =========================================================================
    if (slug && subPath === "/api/subscribe" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }

        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }

        if (!env.STRIPE_PRICE_ID_30MO) {
          return new Response(JSON.stringify({ error: "Missing STRIPE_PRICE_ID_30MO environment variable." }), {
            status: 500,
            headers: jsonHeaders,
          });
        }

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const params = new URLSearchParams();
        params.append("mode", "subscription");
        params.append("customer_email", meta.ownerEmail);
        params.append("line_items[0][price]", env.STRIPE_PRICE_ID_30MO);
        params.append("line_items[0][quantity]", "1");
        params.append("success_url", `${url.origin}/s/${slug}?subscribed=true#admin`);
        params.append("cancel_url", `${url.origin}/s/${slug}#admin`);
        params.append("metadata[store_slug]", slug);
        params.append("subscription_data[metadata][store_slug]", slug);

        const subRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        });
        const session = await subRes.json();
        if (!subRes.ok) {
          return new Response(JSON.stringify({ error: session.error?.message || "Subscription error." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // F. CUSTOMER STRIPE CONNECT CHECKOUT (POST /s/<slug>/api/checkout)
    // =========================================================================
    if (slug && subPath === "/api/checkout" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }
        if (!isStorePlanActive(meta)) {
          return new Response(JSON.stringify({ error: "This store is currently inactive." }), {
            status: 403,
            headers: jsonHeaders,
          });
        }
        if (!meta.stripeAccountId) {
          return new Response(JSON.stringify({ error: "This store hasn't connected payouts yet. Check back soon!" }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        const { items } = await request.json();
        if (!items || !Array.isArray(items) || items.length === 0) {
          return new Response(JSON.stringify({ error: "Basket is empty" }), { status: 400, headers: jsonHeaders });
        }

        const raw = env.SHOP_DATA ? await env.SHOP_DATA.get(`store:${slug}:data`) : null;
        const storeData = raw ? JSON.parse(raw) : { products: [] };
        const shopSettings = normalizeShopSettings(storeData.shopSettings, meta.storeName);

        if (shopSettings.vacationMode) {
          return new Response(JSON.stringify({
            error: shopSettings.vacationMessage || "The shop is currently on a short break. Checkout is paused!",
          }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        const catalog = storeData.products || [];
        const mergedMap = new Map();
        for (const item of items) {
          const qty = Number(item.qty ?? item.quantity ?? 1);
          if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
            return new Response(JSON.stringify({ error: "Invalid item quantity." }), { status: 400, headers: jsonHeaders });
          }

          const official = catalog.find(p => p.id === item.id || p.name === item.name);
          if (!official) {
            return new Response(JSON.stringify({ error: "Product \"" + (item.name || "Unknown") + "\" not found." }), {
              status: 400,
              headers: jsonHeaders,
            });
          }

          if ((official.category || "").trim().toUpperCase() === "HIDE") {
            return new Response(JSON.stringify({ error: "Product \"" + official.name + "\" is currently unavailable." }), {
              status: 400,
              headers: jsonHeaders,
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
        params.append("success_url", `${url.origin}/s/${slug}?success=true&session_id={CHECKOUT_SESSION_ID}`);
        params.append("cancel_url", `${url.origin}/s/${slug}`);
        params.append("shipping_address_collection[allowed_countries][" + zeroIdx + "]", shopSettings.shippingCountry || "US");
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
                headers: jsonHeaders,
              });
            }
            if (qty > available) {
              return new Response(JSON.stringify({ error: "Only " + available + " of \"" + official.name + "\" left in stock." }), {
                status: 400,
                headers: jsonHeaders,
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
        params.append("metadata[store_slug]", slug);

        const freeThreshold = shopSettings.freeShippingThreshold;
        const flatRateCents = Math.round(shopSettings.flatShippingRate * 100);
        const qualifiesFree = subtotal >= freeThreshold;
        const shippingAmount = qualifiesFree ? 0 : flatRateCents;
        const shippingLabel = qualifiesFree
          ? (freeThreshold === 0 ? "Free Standard Shipping" : `Free Standard Shipping ($${freeThreshold.toFixed(2)}+ Order)`)
          : "Standard Shipping";

        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][type]", "fixed_amount");
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][fixed_amount][amount]", String(shippingAmount));
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][fixed_amount][currency]", "usd");
        params.append("shipping_options[" + zeroIdx + "][shipping_rate_data][display_name]", shippingLabel);

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const stripeRes = await fetch("https://" + stripeHost + "/v1/checkout/sessions", {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
            "Stripe-Account": meta.stripeAccountId,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        });

        const session = await stripeRes.json();
        if (!stripeRes.ok) {
          return new Response(JSON.stringify({ error: session.error?.message || "Stripe error" }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // 6A. CONFIRM ORDER & SUBTRACT STOCK ON RETURN (POST /s/<slug>/api/confirm-order)
    if (slug && subPath === "/api/confirm-order" && request.method === "POST") {
      try {
        const meta = await loadStoreMeta(slug);
        if (!meta || !meta.stripeAccountId) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }

        const { sessionId } = await request.json();
        if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
          return new Response(JSON.stringify({ error: "Invalid session ID" }), { status: 400, headers: jsonHeaders });
        }

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const verifyRes = await fetch("https://" + stripeHost + "/v1/checkout/sessions/" + encodeURIComponent(sessionId), {
          method: "GET",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
            "Stripe-Account": meta.stripeAccountId,
          },
        });

        if (!verifyRes.ok) {
          return new Response(JSON.stringify({ error: "Could not verify session" }), { status: 400, headers: jsonHeaders });
        }

        const session = await verifyRes.json();
        const result = await deductStockOnce(env, slug, session);
        return new Response(JSON.stringify(result), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // 6B. STRIPE CONNECT ORDER WEBHOOK (POST /api/stripe-webhook)
    if (url.pathname === "/api/stripe-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sig = request.headers.get("stripe-signature");
        const webhookSecret = env.STRIPE_CONNECT_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET;
        const isValid = await verifyStripeSignature(rawBody, sig, webhookSecret);

        if (!isValid) {
          return new Response("Invalid signature", { status: 400 });
        }

        const event = JSON.parse(rawBody);
        if (event.type === "checkout.session.completed") {
          const session = event.data.object;
          const targetSlug = session.metadata?.store_slug;
          if (targetSlug) {
            await deductStockOnce(env, targetSlug, session);
          }
        } else if (event.type === "account.updated") {
          const account = event.data.object;
          const targetSlug = account.metadata?.store_slug;
          if (targetSlug) {
            const metaKey = `store:${targetSlug}:meta`;
            const rawMeta = await env.SHOP_DATA.get(metaKey);
            if (rawMeta) {
              const meta = JSON.parse(rawMeta);
              meta.stripeChargesEnabled = Boolean(account.charges_enabled);
              await env.SHOP_DATA.put(metaKey, JSON.stringify(meta));
            }
          }
        }

        return new Response(JSON.stringify({ received: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // G. STATIC ASSET & SPA PAGE ROUTING
    // =========================================================================
    // Serve index.html for any valid storefront path (/s/<slug>)
    if (slug && (subPath === "/" || subPath === "")) {
      const meta = await loadStoreMeta(slug);
      if (!meta) {
        return Response.redirect(`${url.origin}/?notfound=${encodeURIComponent(slug)}`, 302);
      }
      return env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request));
    }

    // Serve landing.html at the root path (/)
    if (url.pathname === "/" || url.pathname === "") {
      return env.ASSETS.fetch(new Request(`${url.origin}/landing.html`, request));
    }

    // Serve all other static assets (CSS, JS, mini-games, icons)
    return env.ASSETS.fetch(request);
  },
};
