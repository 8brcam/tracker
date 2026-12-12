async function sendEmail(env, { to, subject, html }) {
  if (!env.RESEND_API_KEY || !to) return false;
  const from = env.EMAIL_FROM || "Boutique Store <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to, subject, html }),
    });
    return res.ok;
  } catch (e) {
    console.error("Email send failed:", e);
    return false;
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // =========================================================================
    // HELPERS & CRYPTO UTILITIES
    // =========================================================================
     const jsonHeaders = { "Content-Type": "application/json" };

          // All games point to /cashcatch.html for testing — swap each file beside its TODO comment when ready!
    const GAME_CATALOG = {
      standard: [
        { id: "game-scratch",    label: "Scratch",        file: "/cashcatch.html", width: 315, height: 435, free: true,  priceCents: 0,   comingSoon: false }, // TODO: swap to /scratch.html
        { id: "game-cashcatch",  label: "Cash Catch",     file: "/cashcatch.html", width: 315, height: 435, free: true,  priceCents: 0,   comingSoon: false }, // REAL FILE: /cashcatch.html
        { id: "game-queenmatch", label: "Queen Match",    file: "/cashcatch.html", width: 315, height: 435, free: false, priceCents: 700, comingSoon: false }, // TODO: swap to /queenmatch.html
        { id: "game-snoopy",     label: "Snoopy",         file: "/cashcatch.html", width: 315, height: 435, free: false, priceCents: 700, comingSoon: false }, // TODO: swap to /Snoopy.html
        { id: "game-binder",     label: "Binder Stacker", file: "/cashcatch.html", width: 315, height: 435, free: false, priceCents: 700, comingSoon: false }  // TODO: swap to /BinderStacker.html
      ],
      seasonal: [
        // --- HALLOWEEN EDITION (5 Games) ---
        { id: "halloween-scratch",    holiday: "Halloween",   label: "Halloween Scratch",        file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /halloween-scratch.html
        { id: "halloween-cashcatch",  holiday: "Halloween",   label: "Halloween Cash Catch",     file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /halloween-cashcatch.html
        { id: "halloween-queenmatch", holiday: "Halloween",   label: "Halloween Queen Match",    file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /halloween-queenmatch.html
        { id: "halloween-snoopy",     holiday: "Halloween",   label: "Halloween Snoopy",         file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /halloween-snoopy.html
        { id: "halloween-binder",     holiday: "Halloween",   label: "Halloween Binder Stacker", file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /halloween-binder.html

        // --- CHRISTMAS EDITION (5 Games) ---
        { id: "christmas-scratch",    holiday: "Christmas",   label: "Christmas Scratch",        file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /christmas-scratch.html
        { id: "christmas-cashcatch",  holiday: "Christmas",   label: "Christmas Cash Catch",     file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /christmas-cashcatch.html
        { id: "christmas-queenmatch", holiday: "Christmas",   label: "Christmas Queen Match",    file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /christmas-queenmatch.html
        { id: "christmas-snoopy",     holiday: "Christmas",   label: "Christmas Snoopy",         file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /christmas-snoopy.html
        { id: "christmas-binder",     holiday: "Christmas",   label: "Christmas Binder Stacker", file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /christmas-binder.html

        // --- VALENTINE'S EDITION (5 Games) ---
        { id: "valentine-scratch",    holiday: "Valentine's", label: "Valentine's Scratch",        file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /valentine-scratch.html
        { id: "valentine-cashcatch",  holiday: "Valentine's", label: "Valentine's Cash Catch",     file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /valentine-cashcatch.html
        { id: "valentine-queenmatch", holiday: "Valentine's", label: "Valentine's Queen Match",    file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /valentine-queenmatch.html
        { id: "valentine-snoopy",     holiday: "Valentine's", label: "Valentine's Snoopy",         file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /valentine-snoopy.html
        { id: "valentine-binder",     holiday: "Valentine's", label: "Valentine's Binder Stacker", file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /valentine-binder.html

        // --- EASTER EDITION (5 Games) ---
        { id: "easter-scratch",       holiday: "Easter",      label: "Easter Scratch",        file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /easter-scratch.html
        { id: "easter-cashcatch",     holiday: "Easter",      label: "Easter Cash Catch",     file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /easter-cashcatch.html
        { id: "easter-queenmatch",    holiday: "Easter",      label: "Easter Queen Match",    file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /easter-queenmatch.html
        { id: "easter-snoopy",        holiday: "Easter",      label: "Easter Snoopy",         file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }, // TODO: swap to /easter-snoopy.html
        { id: "easter-binder",        holiday: "Easter",      label: "Easter Binder Stacker", file: "/cashcatch.html", width: 315, height: 435, priceCents: 900, comingSoon: false }  // TODO: swap to /easter-binder.html
      ],
      bundles: {
        standard_all: { label: "Full Arcade Bundle (All 5 Standard Games)", priceCents: 1500 },
        seasonal_all: { label: "All-Seasons VIP Bundle (All 20 Holiday Games)", priceCents: 4500 }
      },
            custom: {
        custom_standard: { label: "Custom Branded Game", priceCents: 3500 },
        custom_seasonal: { label: "Custom Seasonal Game", priceCents: 4500 }
      }
    };

    async function getEffectiveGameCatalog(env) {
      const [overridesRaw, legacyLockRaw] = await Promise.all([
        env.SHOP_DATA.get("platform:game_overrides"),
        env.SHOP_DATA.get("platform:games_locked")
      ]);
      const overrides = overridesRaw ? JSON.parse(overridesRaw) : {};
      const legacyLocked = legacyLockRaw === "true";

      const mapGame = (g) => {
        const ov = overrides[g.id] || {};
        const file = (typeof ov.file === "string" && ov.file.trim())
          ? (ov.file.trim().startsWith("/") ? ov.file.trim() : "/" + ov.file.trim())
          : g.file;
        const isLive = g.free ? true : (ov.live !== undefined ? Boolean(ov.live) : !legacyLocked);
        return { ...g, file, comingSoon: !isLive };
      };

      const standard = GAME_CATALOG.standard.map(mapGame);
      const seasonal = GAME_CATALOG.seasonal.map(mapGame);
      const customLive = overrides._customGamesLive !== undefined ? Boolean(overrides._customGamesLive) : !legacyLocked;

      return { ...GAME_CATALOG, locked: !customLive, standard, seasonal };
    }
    function toHex(buffer) {
      return [...new Uint8Array(buffer)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }

    function timingSafeEqual(a, b) {
      if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
        return false;
      }
      let out = 0;
      for (let i = 0; i < a.length; i++) {
        out |= a.charCodeAt(i) ^ b.charCodeAt(i);
      }
      return out === 0;
    }

    async function sha256Hex(str) {
      const data = new TextEncoder().encode(str);
      const hash = await crypto.subtle.digest("SHA-256", data);
      return toHex(hash);
    }

    async function hashPassword(password, saltHex) {
      const salt = saltHex || toHex(crypto.getRandomValues(new Uint8Array(16)));
      const digest = await sha256Hex(`${salt}:${password}`);
      return `${salt}:${digest}`;
    }

    async function verifyPassword(password, storedHash) {
      if (!storedHash || !storedHash.includes(":")) return false;
      const [salt, expected] = storedHash.split(":");
      const actual = await sha256Hex(`${salt}:${password}`);
      return timingSafeEqual(actual, expected);
    }

    async function signSessionToken(slug, expMs, secret) {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        enc.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const payload = `${slug}:${expMs}`;
      const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
      return `${expMs}.${toHex(sig)}`;
    }

    async function verifySessionToken(slug, token, secret) {
      if (!token || !secret || !token.includes(".")) return false;
      const [expStr, sigHex] = token.split(".");
      const expMs = Number(expStr);
      if (!Number.isFinite(expMs) || Date.now() > expMs) return false;
      const expectedToken = await signSessionToken(slug, expMs, secret);
      return timingSafeEqual(token, expectedToken);
    }

    function getCookie(req, name) {
      const header = req.headers.get("Cookie") || "";
      const parts = header.split(";").map((p) => p.trim());
      for (const p of parts) {
        if (p.startsWith(name + "=")) {
          return decodeURIComponent(p.slice(name.length + 1));
        }
      }
      return "";
    }

    function buildSessionCookie(slug, token, isSecure) {
      const secureFlag = isSecure ? "; Secure" : "";
      return `bd_session_${slug}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=14400${secureFlag}`;
    }

    function clearSessionCookie(slug, isSecure) {
      const secureFlag = isSecure ? "; Secure" : "";
      return `bd_session_${slug}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
    }

    function sanitizeSlug(raw) {
      return String(raw || "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
    }

     const RESERVED_SLUGS = new Set([
      "api", "admin", "platform-admin", "login", "signup", "billing", "stripe",
      "assets", "static", "landing", "index", "app", "www", "support", "help",
      "s", "terms", "privacy", "contact", "about", "pricing", "robots", "sitemap", "favicon"
    ]);

    function isStorePlanActive(meta) {
      if (!meta) return false;
      if (meta.planStatus === "active") return true;
      if (meta.planStatus === "trialing" && meta.trialEndsAt) {
        return Date.now() < new Date(meta.trialEndsAt).getTime();
      }
      return false;
    }

    async function loadStoreMeta(slug) {
      const raw = await env.SHOP_DATA.get(`store:${slug}:meta`);
      return raw ? JSON.parse(raw) : null;
    }

    async function isStoreAdminAuthorized(req, env, slug, meta, bodyPassword) {
      if (!meta) return false;
      const cookieToken = getCookie(req, `bd_session_${slug}`);
      if (cookieToken && env.SESSION_SECRET) {
        const ok = await verifySessionToken(slug, cookieToken, env.SESSION_SECRET);
        if (ok) return true;
      }
      if (typeof bodyPassword === "string" && bodyPassword.length > 0) {
        return verifyPassword(bodyPassword, meta.passwordHash);
      }
      return false;
    }

    async function verifyStripeWebhook(rawBody, sigHeader, secret) {
      if (!sigHeader || !secret) return false;
      const parts = Object.fromEntries(
        sigHeader.split(",").map((kv) => {
          const [k, v] = kv.split("=");
          return [k, v];
        })
      );
      if (!parts.t || !parts.v1) return false;
      if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;

      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        enc.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const signed = await crypto.subtle.sign(
        "HMAC",
        key,
        enc.encode(`${parts.t}.${rawBody}`)
      );
      return timingSafeEqual(toHex(signed), parts.v1);
    }

    function normalizeShopSettings(rawSettings, fallbackStoreName = "My Boutique") {
      const s = rawSettings && typeof rawSettings === "object" ? rawSettings : {};
      return {
        ...s,
        storeName: typeof s.storeName === "string" && s.storeName.trim() ? s.storeName : fallbackStoreName,
        freeShippingThreshold: Number.isFinite(Number(s.freeShippingThreshold)) ? Math.max(0, Number(s.freeShippingThreshold)) : 50,
        flatShippingRate: Number.isFinite(Number(s.flatShippingRate)) ? Math.max(0, Number(s.flatShippingRate)) : 6,
        shippingCountry: typeof s.shippingCountry === "string" && s.shippingCountry ? s.shippingCountry : "US",
        contactEmail: typeof s.contactEmail === "string" ? s.contactEmail : "",
        youtubeChannelId: typeof s.youtubeChannelId === "string" ? s.youtubeChannelId : "",
        welcomeText: typeof s.welcomeText === "string" && s.welcomeText
          ? s.welcomeText
          : `Welcome to ${fallbackStoreName}! Browse our handmade goods and favorites below. Click any product for a closer look and full details.`,
        shopSectionTitle: typeof s.shopSectionTitle === "string" && s.shopSectionTitle ? s.shopSectionTitle : "Featured Items",
        reviewsSectionTitle: typeof s.reviewsSectionTitle === "string" && s.reviewsSectionTitle ? s.reviewsSectionTitle : "Customer Love & Reviews",
        loginGreetingName: typeof s.loginGreetingName === "string" && s.loginGreetingName ? s.loginGreetingName : `${fallbackStoreName}!`,
      };
    }

            function dataUrlToBinary(dataUrl) {
      const [header, b64] = dataUrl.split(",");
      const mime = header.match(/data:(.*?);/)?.[1] || "application/octet-stream";
      const bytes = Uint8Array.from(atob(b64 || ""), (c) => c.charCodeAt(0));
      return { mime, bytes };
    }

    async function extractImagesToKV(env, slug, obj) {
      if (!obj || typeof obj !== "object") return obj;
      if (Array.isArray(obj)) {
        return Promise.all(obj.map((item) => extractImagesToKV(env, slug, item)));
      }
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === "string" && v.startsWith("data:image/")) {
          const id = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
          const { mime, bytes } = dataUrlToBinary(v);
          await env.MEDIA_BUCKET.put(`img/${slug}/${id}`, bytes, {
            httpMetadata: { contentType: mime }
          });
          out[k] = `/${slug}/img/${id}`;
        } else {
          out[k] = await extractImagesToKV(env, slug, v);
        }
      }
      return out;
    }

    const imgMatch = url.pathname.match(/^\/([a-z0-9-]+)\/img\/([a-zA-Z0-9_-]+)$/);
    if (imgMatch && request.method === "GET") {
      const r2Obj = await env.MEDIA_BUCKET.get(`img/${imgMatch[1]}/${imgMatch[2]}`);
      if (!r2Obj) return new Response("Not found", { status: 404 });
      return new Response(r2Obj.body, {
        headers: {
          "Content-Type": r2Obj.httpMetadata?.contentType || "image/jpeg",
          "Cache-Control": "public, max-age=31536000, immutable"
        }
      });
    }

          const dlMatch = url.pathname.match(/^\/([a-z0-9-]+)\/download\/([a-zA-Z0-9_-]+)$/);
    if (dlMatch && request.method === "GET") {
      const [, dlSlug, dlToken] = dlMatch;
      const grantRaw = await env.SHOP_DATA.get(`dl_token:${dlSlug}:${dlToken}`);
      if (!grantRaw) return new Response("Download link expired or invalid.", { status: 404 });
      const grant = JSON.parse(grantRaw);
      const r2File = await env.MEDIA_BUCKET.get(`digital/${dlSlug}/${grant.fileId}`);
      if (!r2File) return new Response("Digital file not found.", { status: 404 });
      const origName = r2File.customMetadata?.fileName || "download";
      const safeName = origName.replace(/[^a-zA-Z0-9._-]/g, "_");
      return new Response(r2File.body, {
        headers: {
          "Content-Type": r2File.httpMetadata?.contentType || "application/octet-stream",
          "Content-Disposition": `attachment; filename="${safeName}"`,
          "Cache-Control": "no-store"
        }
      });
    }

    // =========================================================================
    // A. SAAS PLATFORM SIGNUP (POST /api/signup)
    // =========================================================================
    if (url.pathname === "/api/signup" && request.method === "POST") {
      try {
        const body = await request.json();
        const storeName = String(body.storeName || "").trim().slice(0, 80);
        const slug = sanitizeSlug(body.slug || storeName);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const rawCountry = String(body.country || "US").trim().toUpperCase();
        const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "US";

        if (!storeName || !slug || slug.length < 3 || RESERVED_SLUGS.has(slug)) {
          return new Response(
            JSON.stringify({ error: "Please choose a valid, available store link (3+ characters)." }),
            { status: 400, headers: jsonHeaders }
          );
        }
        if (!email || !email.includes("@")) {
          return new Response(
            JSON.stringify({ error: "Please enter a valid email address." }),
            { status: 400, headers: jsonHeaders }
          );
        }
        if (password.length < 6) {
          return new Response(
            JSON.stringify({ error: "Password must be at least 6 characters." }),
            { status: 400, headers: jsonHeaders }
          );
        }

        const existing = await env.SHOP_DATA.get(`store:${slug}:meta`);
        if (existing) {
          return new Response(
            JSON.stringify({ error: "That store URL is already taken. Try another!" }),
            { status: 409, headers: jsonHeaders }
          );
        }

        const passwordHash = await hashPassword(password);
        const trialDays = 14;
        const trialEndsAt = new Date(Date.now() + trialDays * 86400000).toISOString();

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
          products: [
            {
              id: "product-1",
              name: "Sample Boutique Item",
              price: 15.0,
              stock: 10,
              category: "",
              image: "https://placehold.co/600x400/fdf6f8/d85a82.png?text=Sample+Product",
              images: ["https://placehold.co/600x400/fdf6f8/d85a82.png?text=Sample+Product"],
              shortDesc: "Edit or replace this sample item in your store editor!",
              fullDesc: "Click #admin to customize this product, upload photos, and set your own prices.",
              youtube: "",
            },
          ],
          approvedReviews: [],
          pendingReviews: [],
          categories: [],
          recentOrders: [],
          shopSettings: normalizeShopSettings({
            storeName,
            contactEmail: email,
            shippingCountry: country,
            printShopTitle: storeName,
            loginGreetingName: storeName + "!",
          }, storeName),
        };

        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(initialData));

        const headers = new Headers(jsonHeaders);
        if (env.SESSION_SECRET) {
          const expMs = Date.now() + 4 * 3600 * 1000;
          const token = await signSessionToken(slug, expMs, env.SESSION_SECRET);
          headers.append("Set-Cookie", buildSessionCookie(slug, token, url.protocol === "https:"));
        }

        return new Response(
          JSON.stringify({
            success: true,
            slug,
            redirectUrl: `/${slug}#admin`,
            trialEndsAt,
          }),
          { status: 201, headers }
        );
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // B. SAAS PLATFORM BILLING WEBHOOK ($30/mo Subscription Events)
    // =========================================================================
    if (url.pathname === "/api/billing-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sigHeader = request.headers.get("stripe-signature");

        if (env.STRIPE_WEBHOOK_SECRET) {
          const valid = await verifyStripeWebhook(rawBody, sigHeader, env.STRIPE_WEBHOOK_SECRET);
          if (!valid) {
            return new Response("Invalid signature", { status: 400 });
          }
        }

        const event = JSON.parse(rawBody);
        const obj = event.data?.object || {};

                if (event.type === "checkout.session.completed" && obj.mode === "subscription") {
          const slug = obj.metadata?.store_slug;
          if (slug) {
            const meta = await loadStoreMeta(slug);
            if (meta) {
              meta.planStatus = "active";
              meta.stripeCustomerId = obj.customer || meta.stripeCustomerId;
              meta.stripeSubscriptionId = obj.subscription || meta.stripeSubscriptionId;
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
              if (obj.customer) {
                await env.SHOP_DATA.put(`billing_cust:${obj.customer}`, slug);
              }
            }
          }
        } else if (event.type === "checkout.session.completed" && obj.mode === "payment") {
          const slug = obj.metadata?.store_slug;
          const purchaseType = obj.metadata?.purchase_type;
          const targetId = obj.metadata?.target_id || "";

          if (slug && purchaseType) {
            const meta = await loadStoreMeta(slug);
            if (meta) {
              if (!Array.isArray(meta.unlockedGames)) meta.unlockedGames = [];
              const addUnlock = (id) => {
                if (!meta.unlockedGames.includes(id)) meta.unlockedGames.push(id);
              };

              if (purchaseType === "single_standard" || purchaseType === "single_seasonal") {
                addUnlock(targetId);
              } else if (purchaseType === "bundle_standard") {
                GAME_CATALOG.standard.filter(g => !g.free && !g.comingSoon).forEach(g => addUnlock(g.id));
              } else if (purchaseType === "bundle_seasonal") {
                GAME_CATALOG.seasonal.filter(g => !g.comingSoon).forEach(g => addUnlock(g.id));
               } else if (purchaseType === "custom_standard" || purchaseType === "custom_seasonal") {
                if (!Array.isArray(meta.customOrders)) meta.customOrders = [];
                const newCustomOrder = {
                  id: "cust_" + Date.now(),
                  slug,
                  storeName: meta.storeName || slug,
                  ownerEmail: meta.ownerEmail || "",
                  type: purchaseType,
                  baseGame: obj.metadata?.base_game || "",
                  holiday: obj.metadata?.holiday || "",
                  websiteUrl: obj.metadata?.website_url || "",
                  status: "pending",
                  file: "",
                  label: "",
                  createdAt: new Date().toISOString()
                };
                meta.customOrders.push(newCustomOrder);
               const queueRaw = await env.SHOP_DATA.get("platform:custom_orders");
                const queue = queueRaw ? JSON.parse(queueRaw) : [];
                queue.unshift(newCustomOrder);
                await env.SHOP_DATA.put("platform:custom_orders", JSON.stringify(queue.slice(0, 200)));
              }
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));

              const isCustom = purchaseType === "custom_standard" || purchaseType === "custom_seasonal";
              if (meta.ownerEmail) {
                await sendEmail(env, {
                  to: meta.ownerEmail,
                  subject: isCustom
                    ? `Custom Branded Game Order Received (${meta.storeName})`
                    : `Mini-Game Unlocked on ${meta.storeName}!`,
                  html: isCustom
                    ? `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                        <h2 style="color:#d85a82;margin-top:0;">Custom Game Order Received!</h2>
                        <p>Hi ${meta.storeName},</p>
                        <p>Thank you for ordering a custom branded mini-game (<strong>${obj.metadata?.base_game || "Arcade Game"}</strong>)! I'll pull your storefront theme, colors, and products to build it for you and notify you as soon as it's live in your editor.</p>
                        <p style="margin-top:20px;"><a href="${url.origin}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Open Store Editor</a></p>
                      </div>`
                    : `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                        <h2 style="color:#d85a82;margin-top:0;">Your New Mini-Game Is Unlocked!</h2>
                        <p>Hi ${meta.storeName},</p>
                        <p>Your arcade upgrade is now unlocked! Open your Store Editor and expand <strong>Mini-Games Arcade &amp; Rewards</strong> to toggle it on or customize its name.</p>
                        <p style="margin-top:20px;"><a href="${url.origin}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Open Store Editor</a></p>
                      </div>`
                });
              }

              if (isCustom && env.ADMIN_EMAIL) {
                await sendEmail(env, {
                  to: env.ADMIN_EMAIL,
                  subject: `New Custom Game Order from ${meta.storeName} (/${slug})`,
                  html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                    <h2 style="color:#d85a82;margin-top:0;">New Custom Game Order!</h2>
                    <p><strong>Store:</strong> ${meta.storeName} (/${slug})</p>
                    <p><strong>Base Game:</strong> ${obj.metadata?.base_game || "Not specified"}</p>
                    <p><strong>Holiday:</strong> ${obj.metadata?.holiday || "Standard"}</p>
                    <p><strong>Website:</strong> ${obj.metadata?.website_url || ""}</p>
                    <p><strong>Owner Email:</strong> ${meta.ownerEmail || ""}</p>
                    <p style="margin-top:20px;"><a href="${url.origin}/platform-admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Open Platform Admin</a></p>
                  </div>`
                });
              }
            }
          }
        } else if (
          event.type === "customer.subscription.updated" ||
          event.type === "customer.subscription.deleted"
        ) {
          let slug = obj.metadata?.store_slug;
          if (!slug && obj.customer) {
            slug = await env.SHOP_DATA.get(`billing_cust:${obj.customer}`);
          }
          if (slug) {
            const meta = await loadStoreMeta(slug);
            if (meta) {
              const status = obj.status;
              if (status === "active" || status === "trialing") {
                meta.planStatus = status;
              } else {
                meta.planStatus = "canceled";
              }
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
            }
          }
        }

        return new Response(JSON.stringify({ received: true }), { status: 200, headers: jsonHeaders });
      } catch (err) {
        return new Response(`Webhook Error: ${err.message}`, { status: 400 });
      }
    }

    // =========================================================================
    // C. STRIPE CONNECT WEBHOOK (Storefront Customer Orders & Merchant Onboarding)
    // =========================================================================
    if (url.pathname === "/api/stripe-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sigHeader = request.headers.get("stripe-signature");
        const connectSecret = env.STRIPE_CONNECT_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET;

        if (connectSecret) {
          const valid = await verifyStripeWebhook(rawBody, sigHeader, connectSecret);
          if (!valid) {
            return new Response("Invalid signature", { status: 400 });
          }
        }

        const event = JSON.parse(rawBody);
        const obj = event.data?.object || {};

        if (event.type === "account.updated") {
          const slug = obj.metadata?.store_slug;
          if (slug) {
            const meta = await loadStoreMeta(slug);
            if (meta) {
              meta.stripeAccountId = obj.id;
              meta.stripeChargesEnabled = Boolean(obj.charges_enabled);
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
            }
          }
        }

          if (event.type === "checkout.session.completed" && obj.mode === "payment") {
          const slug = obj.metadata?.store_slug;
          const itemsStr = obj.metadata?.order_items;
          if (slug && itemsStr) {
            const orderItems = JSON.parse(itemsStr);
            await recordAndDeductOrderOnce(env, slug, obj, orderItems, url.origin);
          }
        }

        return new Response(JSON.stringify({ received: true }), { status: 200, headers: jsonHeaders });
      } catch (err) {
        return new Response(`Connect Webhook Error: ${err.message}`, { status: 400 });
      }
    }

        // =========================================================================
    // PLATFORM ADMIN DASHBOARD (/platform-admin)
    // =========================================================================
    if (url.pathname === "/platform-admin" && request.method === "GET") {
      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Platform Admin</title>
      <style>
        body{font-family:system-ui,sans-serif;background:#fdf6f8;color:#3a2e32;max-width:820px;margin:24px auto;padding:0 16px}
        .card{background:#fff;border:1.5px solid #f8dce4;border-radius:16px;padding:16px;margin-bottom:14px}
        input,textarea{padding:9px 11px;border:1px solid #e5c5ce;border-radius:10px;font-size:14px;width:100%;box-sizing:border-box;margin-top:4px;font-family:inherit}
        button{background:#d85a82;color:#fff;border:none;padding:8px 15px;border-radius:99px;font-weight:700;cursor:pointer;font-size:13px}
        button.sec{background:#fff;color:#d85a82;border:1.5px solid #d85a82}
        .badge{display:inline-block;padding:2px 9px;border-radius:99px;font-size:11px;font-weight:700}
        .grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
        @media(max-width:600px){.grid2{grid-template-columns:1fr}}
      </style></head><body>
      <h1 style="color:#d85a82;margin-bottom:12px;">Platform Admin</h1>
      <div id="loginBox" class="card">
        <label><strong>Master Admin Password</strong></label>
        <input type="password" id="pwd" placeholder="Enter ADMIN_PASSWORD..." onkeydown="if(event.key==='Enter')loadDash()">
        <button style="margin-top:10px;" onclick="loadDash()">Unlock</button>
        <p id="err" style="color:#c04055;font-size:13px;margin-bottom:0;"></p>
      </div>
      <div id="dashArea" style="display:none;">
        <div class="grid2">
          <div class="card">
            <h3 style="margin-top:0;color:#d85a82;">Reset Store Password</h3>
            <input id="resetSlug" placeholder="Store slug (e.g. pinkbudgetco)">
            <input id="resetNewPwd" placeholder="Temp password (6+ chars)" style="margin-top:8px;">
            <button style="margin-top:10px;" onclick="resetPwd()">Set Password</button>
            <p id="resetMsg" style="font-size:12px;margin:8px 0 0;font-weight:600;"></p>
          </div>
          <div class="card">
            <h3 style="margin-top:0;color:#d85a82;">In-Editor Notice</h3>
            <input id="noticeSlug" placeholder="Blank = ALL stores, or store slug">
            <textarea id="noticeMsg" rows="2" placeholder="Notice message (blank to clear)" style="margin-top:8px;"></textarea>
            <div style="display:flex;gap:8px;margin-top:10px;">
              <button onclick="setNotice()">Publish</button>
              <button class="sec" onclick="document.getElementById('noticeMsg').value='';setNotice()">Clear</button>
            </div>
            <p id="noticeStatus" style="font-size:12px;margin:8px 0 0;font-weight:600;"></p>
          </div>
        </div>      
          <div class="card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <h3 style="margin:0;color:#d85a82;">Arcade Games Launch Lock</h3>
            <p id="gamesLockStatusText" style="font-size:13px;color:#7a666d;margin:4px 0 0;">Loading lock status...</p>
          </div>
          <button id="toggleGamesLockBtn" onclick="toggleGamesLock()">Toggle Lock</button>
        </div>
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h3 style="margin:0;color:#d85a82;">Stores (<span id="storeCount">0</span>)</h3>
            <button class="sec" onclick="loadDash()">Refresh</button>
          </div>
          <div id="storesList"></div>
        </div>
        <h3 style="color:#d85a82;">Custom Game Orders</h3>
        <div id="ordersArea"></div>
      </div>
      <script>
        let savedPwd = "";
        async function loadDash() {
          savedPwd = document.getElementById("pwd").value;
          const res = await fetch("/api/platform/custom-orders", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd })
          });
          if (!res.ok) { document.getElementById("err").textContent = "Wrong password."; return; }
          const data = await res.json();
         document.getElementById("loginBox").style.display = "none";
          document.getElementById("dashArea").style.display = "block";
          if (data.globalNotice) document.getElementById("noticeMsg").value = data.globalNotice;
          window.currentGamesLocked = Boolean(data.gamesLocked);
          const lockTxt = document.getElementById("gamesLockStatusText");
          const lockBtn = document.getElementById("toggleGamesLockBtn");
          if (lockTxt && lockBtn) {
            lockTxt.innerHTML = window.currentGamesLocked
              ? "<strong style='color:#d97706;'>LOCKED (Coming Soon):</strong> Only the 2 free games are active. Paid, seasonal &amp; custom orders show Coming Soon."
              : "<strong style='color:#16a34a;'>UNLOCKED (Live):</strong> All games, bundles &amp; custom orders are open for purchase.";
            lockBtn.textContent = window.currentGamesLocked ? "Unlock All Games" : "Lock Paid Games";
          }
          const stores = data.stores || [];
          document.getElementById("storeCount").textContent = stores.length;
          document.getElementById("storesList").innerHTML = !stores.length ? "<p style='font-size:13px;color:#7a666d;'>No stores yet.</p>" : stores.map(s => \`
            <div style="border:1px solid #f8dce4;border-radius:10px;padding:10px;margin-bottom:8px;background:#fff9fb;">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
                <div><strong>\${s.storeName}</strong> (<a href="/\${s.slug}" target="_blank">/\${s.slug}</a>)
                  <span class="badge" style="background:\${s.planStatus==='active'?'#dcfce7':'#fef3c7'};color:\${s.planStatus==='active'?'#166534':'#92400e'};">\${(s.planStatus||'trialing').toUpperCase()}</span>
                  <span class="badge" style="background:\${s.stripeChargesEnabled?'#dbeafe':'#fee2e2'};color:\${s.stripeChargesEnabled?'#1e40af':'#991b1b'};">\${s.stripeChargesEnabled?'Stripe Ready':'No Stripe'}</span>
                </div>
                <div style="display:flex;gap:6px;">
                  <button class="sec" style="padding:4px 9px;font-size:11px;" onclick="updPlan('\${s.slug}','extend')">+14d Trial</button>
                  <button style="padding:4px 9px;font-size:11px;" onclick="updPlan('\${s.slug}','comp')">Free Active</button>
                </div>
              </div>
              <div style="font-size:12px;color:#7a666d;margin-top:4px;">\${s.ownerEmail} &bull; \${s.country||'US'}</div>
            </div>
          \`).join("");
          const area = document.getElementById("ordersArea");
          area.innerHTML = !data.orders.length ? "<div class='card'>No custom game orders yet!</div>" : data.orders.map(o => \`
            <div class="card">
              <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
                <strong>\${o.storeName} (/\${o.slug})</strong>
                <span class="badge" style="background:\${o.status==='delivered'?'#dcfce7':'#fef3c7'};color:\${o.status==='delivered'?'#166534':'#92400e'};">\${o.status.toUpperCase()}</span>
              </div>
              <div style="font-size:13px;margin-bottom:8px;">\${o.baseGame} &bull; <a href="\${o.websiteUrl}" target="_blank">\${o.websiteUrl}</a> &bull; \${o.ownerEmail}</div>
              <div class="grid2" style="margin-bottom:8px;">
                <input id="lbl-\${o.id}" value="\${o.label || 'Custom ' + o.baseGame}">
                <input id="file-\${o.id}" value="\${o.file || '/cashcatch.html'}">
              </div>
              <button onclick="deliver('\${o.slug}','\${o.id}')">Save &amp; Deliver</button>
            </div>
          \`).join("");
        }
        async function resetPwd() {
          const msg = document.getElementById("resetMsg");
          const res = await fetch("/api/platform/reset-store-password", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, slug: document.getElementById("resetSlug").value, newPassword: document.getElementById("resetNewPwd").value })
          });
          const d = await res.json();
          msg.style.color = res.ok ? "#16a34a" : "#c04055";
          msg.textContent = res.ok ? "Updated! Email: " + (d.ownerEmail || "") : (d.error || "Error");
        }
                async function toggleGamesLock() {
          const res = await fetch("/api/platform/toggle-games-lock", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, locked: !window.currentGamesLocked })
          });
          if (res.ok) loadDash();
        }

        async function setNotice() {
          const st = document.getElementById("noticeStatus");
          const message = document.getElementById("noticeMsg").value;
          const res = await fetch("/api/platform/set-notice", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, slug: document.getElementById("noticeSlug").value, message })
          });
          st.style.color = res.ok ? "#16a34a" : "#c04055";
          st.textContent = res.ok ? "Saved!" : "Error";
        }
        async function updPlan(slug, action) {
          const res = await fetch("/api/platform/update-plan", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, slug, action })
          });
          if (res.ok) loadDash();
        }
        async function deliver(slug, orderId) {
          const res = await fetch("/api/platform/deliver-custom", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, slug, orderId, label: document.getElementById("lbl-" + orderId).value, file: document.getElementById("file-" + orderId).value })
          });
          if (res.ok) { alert("Delivered!"); loadDash(); }
        }
      <\/script></body></html>`;
      return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
       if (url.pathname === "/api/platform/custom-orders" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const [queueRaw, globalNoticeRaw, overridesRaw, noticeKeysList, keyList] = await Promise.all([
        env.SHOP_DATA.get("platform:custom_orders"),
        env.SHOP_DATA.get("platform:notice:global"),
        env.SHOP_DATA.get("platform:game_overrides"),
        env.SHOP_DATA.list({ prefix: "platform:notice:" }),
        env.SHOP_DATA.list({ prefix: "store:" })
      ]);
      const orders = queueRaw ? JSON.parse(queueRaw) : [];
      const globalNoticeObj = globalNoticeRaw ? JSON.parse(globalNoticeRaw) : null;
      const gameOverrides = overridesRaw ? JSON.parse(overridesRaw) : {};
      const directNotices = noticeKeysList.keys
        .filter(k => k.name !== "platform:notice:global")
        .map(k => ({ slug: k.name.replace("platform:notice:", "") }));

      const metaKeys = keyList.keys.filter(k => k.name.endsWith(":meta"));
      const stores = (await Promise.all(metaKeys.map(async k => {
        const raw = await env.SHOP_DATA.get(k.name);
        if (!raw) return null;
        const m = JSON.parse(raw);
        const dataRaw = await env.SHOP_DATA.get(`store:${m.slug}:data`);
        const d = dataRaw ? JSON.parse(dataRaw) : {};
        const trialDaysLeft = m.trialEndsAt
          ? Math.max(0, Math.ceil((new Date(m.trialEndsAt).getTime() - Date.now()) / 86400000))
          : 0;
        return {
          slug: m.slug, storeName: m.storeName, ownerEmail: m.ownerEmail, country: m.country,
          planStatus: m.planStatus, trialEndsAt: m.trialEndsAt, trialDaysLeft,
          productCount: Array.isArray(d.products) ? d.products.length : 0,
          orderCount: Array.isArray(d.recentOrders) ? d.recentOrders.length : 0,
          stripeChargesEnabled: Boolean(m.stripeChargesEnabled), createdAt: m.createdAt
        };
      }))).filter(Boolean).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

      return new Response(JSON.stringify({
        orders, stores, catalog: GAME_CATALOG, gameOverrides, directNotices,
        globalNotice: globalNoticeObj ? globalNoticeObj.text : ""
      }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/save-games" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const overrides = body.overrides && typeof body.overrides === "object" ? body.overrides : {};
      await env.SHOP_DATA.put("platform:game_overrides", JSON.stringify(overrides));
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }
    if (url.pathname === "/api/platform/reset-store-password" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const targetSlug = sanitizeSlug(body.slug);
      const newPassword = String(body.newPassword || "");
      if (!targetSlug || newPassword.length < 6) {
        return new Response(JSON.stringify({ error: "Valid store slug and 6+ char password required." }), { status: 400, headers: jsonHeaders });
      }
      const meta = await loadStoreMeta(targetSlug);
      if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
      meta.passwordHash = await hashPassword(newPassword);
      await env.SHOP_DATA.put(`store:${targetSlug}:meta`, JSON.stringify(meta));
      return new Response(JSON.stringify({ success: true, ownerEmail: meta.ownerEmail }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/set-notice" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const targetSlug = sanitizeSlug(body.slug);
      const msg = String(body.message || "").trim().slice(0, 400);
      const kvKey = targetSlug ? `platform:notice:${targetSlug}` : "platform:notice:global";
      if (msg) {
        await env.SHOP_DATA.put(kvKey, JSON.stringify({ id: String(Date.now()), text: msg }));
      } else {
        await env.SHOP_DATA.delete(kvKey);
      }
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

        if (url.pathname === "/api/platform/custom-orders" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const [queueRaw, globalNoticeRaw, overridesRaw, noticeKeysList, keyList] = await Promise.all([
        env.SHOP_DATA.get("platform:custom_orders"),
        env.SHOP_DATA.get("platform:notice:global"),
        env.SHOP_DATA.get("platform:game_overrides"),
        env.SHOP_DATA.list({ prefix: "platform:notice:" }),
        env.SHOP_DATA.list({ prefix: "store:" })
      ]);
      const orders = queueRaw ? JSON.parse(queueRaw) : [];
      const globalNoticeObj = globalNoticeRaw ? JSON.parse(globalNoticeRaw) : null;
      const gameOverrides = overridesRaw ? JSON.parse(overridesRaw) : {};
      const directNotices = noticeKeysList.keys
        .filter(k => k.name !== "platform:notice:global")
        .map(k => ({ slug: k.name.replace("platform:notice:", "") }));

      const metaKeys = keyList.keys.filter(k => k.name.endsWith(":meta"));
      const stores = (await Promise.all(metaKeys.map(async k => {
        const raw = await env.SHOP_DATA.get(k.name);
        if (!raw) return null;
        const m = JSON.parse(raw);
        const dataRaw = await env.SHOP_DATA.get(`store:${m.slug}:data`);
        const d = dataRaw ? JSON.parse(dataRaw) : {};
        const trialDaysLeft = m.trialEndsAt
          ? Math.max(0, Math.ceil((new Date(m.trialEndsAt).getTime() - Date.now()) / 86400000))
          : 0;
        return {
          slug: m.slug, storeName: m.storeName, ownerEmail: m.ownerEmail, country: m.country,
          planStatus: m.planStatus, trialEndsAt: m.trialEndsAt, trialDaysLeft,
          productCount: Array.isArray(d.products) ? d.products.length : 0,
          orderCount: Array.isArray(d.recentOrders) ? d.recentOrders.length : 0,
          stripeChargesEnabled: Boolean(m.stripeChargesEnabled), createdAt: m.createdAt
        };
      }))).filter(Boolean).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

      return new Response(JSON.stringify({
        orders, stores, catalog: GAME_CATALOG, gameOverrides, directNotices,
        globalNotice: globalNoticeObj ? globalNoticeObj.text : ""
      }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/save-games" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const overrides = body.overrides && typeof body.overrides === "object" ? body.overrides : {};
      await env.SHOP_DATA.put("platform:game_overrides", JSON.stringify(overrides));
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

        // =========================================================================
    // MULTI-TENANT STORE ROUTING (/<slug>...)
    // =========================================================================
    const legacySMatch = url.pathname.match(/^\/s\/([a-z0-9-]+)(\/.*)?$/);
    if (legacySMatch) {
      return Response.redirect(`${url.origin}/${legacySMatch[1]}${legacySMatch[2] || ""}${url.search}`, 301);
    }
    const storeMatch = url.pathname.match(/^\/([a-z0-9-]+)(\/.*)?$/);
    const slug = storeMatch && !RESERVED_SLUGS.has(storeMatch[1]) ? storeMatch[1] : null;
    const subPath = storeMatch ? storeMatch[2] || "/" : null;

    if (slug && subPath.startsWith("/api/")) {
      // 1. PUBLIC STOREFRONT DATA (GET /s/<slug>/api/store & /api/data)
      if ((subPath === "/api/store" || subPath === "/api/data") && request.method === "GET") {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), {
            status: 404,
            headers: jsonHeaders,
          });
        }
        const planActive = isStorePlanActive(meta);
        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const parsed = raw ? JSON.parse(raw) : {};
        const shopSettings = normalizeShopSettings(parsed.shopSettings, meta.storeName);

                const unlockedSet = new Set([
          ...GAME_CATALOG.standard.filter(g => g.free).map(g => g.id),
          ...(meta.unlockedGames || [])
        ]);
                const gameToggles = shopSettings.gameToggles || {};
        const deliveredCustoms = (meta.customOrders || [])
          .filter(o => o.status === "delivered" && o.file)
          .map(o => ({
            id: o.id,
            label: o.label || "Custom Branded Game",
            file: o.file,
            width: 315,
            height: 435,
            isCustom: true
          }));

        const productsList = Array.isArray(parsed.products) ? parsed.products : [];
        const activeDeliveredCustoms = deliveredCustoms.filter(c => gameToggles[c.id] !== false);
        const activeRewardsMap = {};
        for (const c of activeDeliveredCustoms) {
          const rw = (shopSettings.customGameRewards && shopSettings.customGameRewards[c.id]) || shopSettings.customGameReward;
          if (!rw) continue;
          const rType = rw.rewardType === "digital_product" ? "digital_product" : "discount";
          if (rType === "digital_product" && rw.freeProductId) {
            const giftProd = productsList.find(p => String(p.id) === String(rw.freeProductId) && p.productType === "digital");
            if (giftProd) {
              activeRewardsMap[c.id] = {
                rewardType: "digital_product",
                freeProductId: String(giftProd.id),
                freeProductName: giftProd.name,
                discountText: "FREE " + giftProd.name,
                winMessage: rw.winMessage || "Congrats! You unlocked a free digital gift:",
                unlockLevel: Number(rw.unlockLevel) || 1
              };
            }
          } else if (rw.code) {
            activeRewardsMap[c.id] = {
              rewardType: "discount",
              discountText: rw.discountText || "15% OFF",
              winMessage: rw.winMessage || "Congrats! Use this code at checkout:",
              unlockLevel: Number(rw.unlockLevel) || 1
            };
          }
        }

        return new Response(
          JSON.stringify({
            storeMeta: {
              slug: meta.slug,
              storeName: meta.storeName,
              planActive,
              stripeReady: Boolean(meta.stripeAccountId),
            },
           gameCatalog: await getEffectiveGameCatalog(env),
            unlockedGames: [...unlockedSet],
            deliveredCustoms,
            customGameRewards: activeRewardsMap,
            customGameReward: activeDeliveredCustoms.length > 0
              ? {
                  discountText: shopSettings.customGameReward?.discountText || "15% OFF",
                  winMessage: shopSettings.customGameReward?.winMessage || "Congrats! Use this code at checkout:",
                  unlockLevel: Number(shopSettings.customGameReward?.unlockLevel) || 1
                }
              : null,
            products: planActive ? parsed.products || [] : [],
            approvedReviews: planActive ? parsed.approvedReviews || [] : [],
            categories: planActive ? parsed.categories || [] : [],
            shopSettings,
          }),
          { headers: jsonHeaders }
        );
      }

      // 2. ADMIN LOGIN & LOGOUT
      if ((subPath === "/api/login" || subPath === "/api/admin/login") && request.method === "POST") {
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const loginFailKey = `login_fails:${slug}:${ip}`;
        const fails = Number(await env.SHOP_DATA.get(loginFailKey) || 0);
        if (fails >= 5) {
          return new Response(
            JSON.stringify({ error: "Too many failed attempts. Please wait 15 minutes and try again." }),
            { status: 429, headers: jsonHeaders }
          );
        }

        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }
        const body = await request.json().catch(() => ({}));
        const attempt = String(body.password || "");
        const ok = await verifyPassword(attempt, meta.passwordHash);
        if (!ok) {
          await env.SHOP_DATA.put(loginFailKey, String(fails + 1), { expirationTtl: 900 });
          return new Response(JSON.stringify({ error: "Incorrect store password." }), { status: 401, headers: jsonHeaders });
        }
        if (fails > 0) await env.SHOP_DATA.delete(loginFailKey);
        const headers = new Headers(jsonHeaders);
        if (env.SESSION_SECRET) {
          const expMs = Date.now() + 4 * 3600 * 1000;
          const token = await signSessionToken(slug, expMs, env.SESSION_SECRET);
          headers.append("Set-Cookie", buildSessionCookie(slug, token, url.protocol === "https:"));
        }
        return new Response(JSON.stringify({ success: true }), { headers });
      }

            if (subPath === "/api/admin/logout" && request.method === "POST") {
        const headers = new Headers(jsonHeaders);
        headers.append("Set-Cookie", clearSessionCookie(slug, url.protocol === "https:"));
        return new Response(JSON.stringify({ success: true }), { headers });
      }

      if (subPath === "/api/admin/change-password" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        const body = await request.json().catch(() => ({}));
        const currentPassword = String(body.currentPassword || "");
        const validOld = await verifyPassword(currentPassword, meta.passwordHash);
        if (!validOld) {
          return new Response(JSON.stringify({ error: "Current password is incorrect." }), { status: 401, headers: jsonHeaders });
        }
        const newPassword = String(body.newPassword || "");
        if (newPassword.length < 6) {
          return new Response(JSON.stringify({ error: "New password must be at least 6 characters." }), { status: 400, headers: jsonHeaders });
        }
        meta.passwordHash = await hashPassword(newPassword);
        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

            if (subPath === "/api/admin/change-email" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }
        const newEmail = String(body.newEmail || "").trim().toLowerCase();
        if (!newEmail || !newEmail.includes("@")) {
          return new Response(JSON.stringify({ error: "Please enter a valid email address." }), { status: 400, headers: jsonHeaders });
        }
                const oldEmail = (meta.ownerEmail || "").toLowerCase();
        meta.ownerEmail = newEmail;
        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));

        const rawData = await env.SHOP_DATA.get(`store:${slug}:data`);
        if (rawData) {
          const storeData = JSON.parse(rawData);
          if (storeData.shopSettings && (!storeData.shopSettings.contactEmail || storeData.shopSettings.contactEmail.toLowerCase() === oldEmail)) {
            storeData.shopSettings.contactEmail = newEmail;
            await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(storeData));
          }
        }
        return new Response(JSON.stringify({ success: true, ownerEmail: newEmail }), { headers: jsonHeaders });
      }

      if (subPath === "/api/admin/forgot-password" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta || !meta.ownerEmail) {
          return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
        }

        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const rateKey = `pwd_reset_limit:${slug}:${ip}`;
        if (await env.SHOP_DATA.get(rateKey)) {
          return new Response(
            JSON.stringify({ error: "Reset link already sent recently. Please check your inbox or wait 5 minutes." }),
            { status: 429, headers: jsonHeaders }
          );
        }

        const resetToken = `${Date.now()}_${crypto.randomUUID().replace(/-/g, "")}`;
        await env.SHOP_DATA.put(
          `pwd_reset:${slug}:${resetToken}`,
          JSON.stringify({ createdAt: Date.now() }),
          { expirationTtl: 1800 }
        );
        await env.SHOP_DATA.put(rateKey, "1", { expirationTtl: 300 });

        const resetLink = `${url.origin}/${slug}?reset_token=${resetToken}`;
        await sendEmail(env, {
          to: meta.ownerEmail,
          subject: `Reset your ${meta.storeName} admin password`,
          html: `
            <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
              <h2 style="color:#d85a82;margin-top:0;">Password Reset Request</h2>
              <p>We received a request to reset the admin password for <strong>${meta.storeName}</strong>.</p>
              <p style="margin:24px 0;">
                <a href="${resetLink}" style="background:#d85a82;color:#fff;padding:12px 22px;border-radius:99px;text-decoration:none;font-weight:bold;">
                  Reset My Password
                </a>
              </p>
              <p style="font-size:13px;color:#7a666d;">This link expires in 30 minutes. If you didn't request this, you can safely ignore this email.</p>
            </div>
          `,
        });

        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

      if (subPath === "/api/admin/reset-password" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });

        const body = await request.json().catch(() => ({}));
        const token = String(body.token || "").trim();
        const newPassword = String(body.newPassword || "");

        if (!token || newPassword.length < 6) {
          return new Response(
            JSON.stringify({ error: "Invalid link or password must be at least 6 characters." }),
            { status: 400, headers: jsonHeaders }
          );
        }

        const kvKey = `pwd_reset:${slug}:${token}`;
        const validToken = await env.SHOP_DATA.get(kvKey);
        if (!validToken) {
          return new Response(
            JSON.stringify({ error: "This reset link has expired or already been used." }),
            { status: 400, headers: jsonHeaders }
          );
        }

        meta.passwordHash = await hashPassword(newPassword);
        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        await env.SHOP_DATA.delete(kvKey);

        const headers = new Headers(jsonHeaders);
        if (env.SESSION_SECRET) {
          const expMs = Date.now() + 4 * 3600 * 1000;
          const sessionToken = await signSessionToken(slug, expMs, env.SESSION_SECRET);
          headers.append("Set-Cookie", buildSessionCookie(slug, sessionToken, url.protocol === "https:"));
        }
        return new Response(JSON.stringify({ success: true }), { headers });
      }

      if (subPath === "/api/admin/delete" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) {
            return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          }

          const body = await request.json().catch(() => ({}));
          const pwd = String(body.password || "");
          const validPassword = await verifyPassword(pwd, meta.passwordHash);

          if (!validPassword) {
            return new Response(JSON.stringify({ error: "Incorrect password. Store was not deleted." }), {
              status: 401,
              headers: jsonHeaders,
            });
          }

          if (meta.stripeSubscriptionId && env.STRIPE_SECRET_KEY) {
            try {
              const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
              await fetch(
                `https://${stripeHost}/v1/subscriptions/${encodeURIComponent(meta.stripeSubscriptionId)}`,
                {
                  method: "DELETE",
                  headers: {
                    "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                  },
                }
              );
            } catch (e) {}
          }

                    for (const prefix of [`img/${slug}/`, `digital/${slug}/`]) {
            let cursor;
            do {
              const listed = await env.MEDIA_BUCKET.list({ prefix, cursor });
              if (listed.objects.length > 0) {
                await env.MEDIA_BUCKET.delete(listed.objects.map((o) => o.key));
              }
              cursor = listed.truncated ? listed.cursor : undefined;
            } while (cursor);
          }

          await env.SHOP_DATA.delete(`store:${slug}:meta`);
          await env.SHOP_DATA.delete(`store:${slug}:data`);
          if (meta.stripeCustomerId) {
            await env.SHOP_DATA.delete(`billing_cust:${meta.stripeCustomerId}`);
          }

          const headers = new Headers(jsonHeaders);
          headers.append("Set-Cookie", clearSessionCookie(slug, url.protocol === "https:"));
          return new Response(JSON.stringify({ success: true }), { headers });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }
      // 3. ADMIN LOAD (POST /s/<slug>/api/admin/load)
      if (subPath === "/api/admin/load" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }
        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }

        // Auto-sync Stripe Connect status
        if (meta.stripeAccountId && !meta.stripeChargesEnabled && env.STRIPE_SECRET_KEY) {
          try {
            const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
            const acctCheck = await fetch(
              `https://${stripeHost}/v1/accounts/${encodeURIComponent(meta.stripeAccountId)}`,
              {
                headers: {
                  "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                },
              }
            );
            if (acctCheck.ok) {
              const acctData = await acctCheck.json();
              if (acctData.charges_enabled || acctData.details_submitted) {
                meta.stripeChargesEnabled = true;
                await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
              }
            }
          } catch (e) {}
        }

        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [], recentOrders: [] };
        data.shopSettings = normalizeShopSettings(data.shopSettings, meta.storeName);

        const trialDaysLeft = meta.trialEndsAt
          ? Math.max(0, Math.ceil((new Date(meta.trialEndsAt).getTime() - Date.now()) / 86400000))
          : 0;

        const headers = new Headers(jsonHeaders);
        if (env.SESSION_SECRET) {
          const expMs = Date.now() + 4 * 3600 * 1000;
          const token = await signSessionToken(slug, expMs, env.SESSION_SECRET);
          headers.append("Set-Cookie", buildSessionCookie(slug, token, url.protocol === "https:"));
        }

          const [directNoticeRaw, globalNoticeRaw, effectiveCatalog] = await Promise.all([
          env.SHOP_DATA.get(`platform:notice:${slug}`),
          env.SHOP_DATA.get("platform:notice:global"),
          getEffectiveGameCatalog(env)
        ]);
        const platformNotice = directNoticeRaw
          ? JSON.parse(directNoticeRaw)
          : (globalNoticeRaw ? JSON.parse(globalNoticeRaw) : null);

                return new Response(
          JSON.stringify({
            ...data,
            ownerEmail: meta.ownerEmail || "",
            platformNotice,
            gameCatalog: effectiveCatalog,
            unlockedGames: meta.unlockedGames || [],
            customOrders: meta.customOrders || [],
            billing: {

              planStatus: meta.planStatus,
              planActive: isStorePlanActive(meta),
              trialEndsAt: meta.trialEndsAt,
              trialDaysLeft,
              stripeAccountId: meta.stripeAccountId,
              stripeConnected: Boolean(meta.stripeAccountId),
              stripeChargesEnabled: Boolean(meta.stripeChargesEnabled),
            },
          }),
          { headers }
        );
      }

      // 4. ADMIN SAVE (POST /s/<slug>/api/admin/save)
      if (subPath === "/api/admin/save" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }
        const body = await request.json();
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }
        if (!isStorePlanActive(meta)) {
          return new Response(
            JSON.stringify({ error: "Your 14-day trial has ended. Subscribe ($20/mo) to publish updates." }),
            { status: 402, headers: jsonHeaders }
          );
        }

        const existingRaw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const existingData = existingRaw ? JSON.parse(existingRaw) : {};

        const normalizedSettings = normalizeShopSettings(
          body.shopSettings || existingData.shopSettings,
          meta.storeName
        );
        if (normalizedSettings.storeName !== meta.storeName) {
          meta.storeName = normalizedSettings.storeName;
          await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        }

        const newData = {
          products: Array.isArray(body.products) ? body.products : (existingData.products || []),
          approvedReviews: Array.isArray(body.approvedReviews) ? body.approvedReviews : (existingData.approvedReviews || []),
          pendingReviews: Array.isArray(body.pendingReviews) ? body.pendingReviews : (existingData.pendingReviews || []),
          categories: Array.isArray(body.categories) ? body.categories : (existingData.categories || []),
          recentOrders: Array.isArray(body.recentOrders) ? body.recentOrders : (existingData.recentOrders || []),
          shopSettings: normalizedSettings,
        };
        const cleanData = await extractImagesToKV(env, slug, newData);
        await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(cleanData));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

      // 5. SUBMIT REVIEW (POST /s/<slug>/api/review & /api/reviews/submit)
      if ((subPath === "/api/review" || subPath === "/api/reviews/submit") && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta || !isStorePlanActive(meta)) {
            return new Response(JSON.stringify({ error: "Store unavailable." }), { status: 404, headers: jsonHeaders });
          }

          const ip = request.headers.get("CF-Connecting-IP") || "unknown";
          const rateKey = `rate_limit:${slug}:${ip}`;
          const lastSubmit = await env.SHOP_DATA.get(rateKey);
          if (lastSubmit) {
            return new Response(
              JSON.stringify({ error: "You've already submitted a review recently. Please wait a few minutes!" }),
              { status: 429, headers: jsonHeaders }
            );
          }

          const body = await request.json();
          const token = body.turnstileToken;
          if (!token) {
            return new Response(
              JSON.stringify({ error: "Please complete the human verification check." }),
              { status: 400, headers: jsonHeaders }
            );
          }

          const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: `secret=${encodeURIComponent(env.TURNSTILE_SECRET_KEY)}&response=${encodeURIComponent(token)}&remoteip=${encodeURIComponent(ip)}`,
          });
          const verifyOutcome = await verifyRes.json();
          if (!verifyOutcome.success) {
            return new Response(
              JSON.stringify({ error: "Security verification failed. Please refresh and try again." }),
              { status: 403, headers: jsonHeaders }
            );
          }

          const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
          const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [] };
          if (!Array.isArray(data.pendingReviews)) data.pendingReviews = [];

          if (data.pendingReviews.length >= 100) {
            return new Response(
              JSON.stringify({ error: "Review queue is currently full. Please try again later!" }),
              { status: 503, headers: jsonHeaders }
            );
          }

          const rawText = body.comment !== undefined ? body.comment : body.text;
          const rawStars = body.stars !== undefined ? body.stars : body.rating;
          const rawPhoto = body.photo !== undefined ? body.photo : body.image;

          const cleanText = String(rawText || "").replace(/<[^>]*>?/gm, "").trim().slice(0, 600);
          const cleanName = String(body.name || "Happy Customer").replace(/<[^>]*>?/gm, "").trim().slice(0, 50);

          if (!cleanText) {
            return new Response(JSON.stringify({ error: "Review text cannot be empty." }), {
              status: 400,
              headers: jsonHeaders,
            });
          }

          const newReview = {
            id: "rev_" + Date.now(),
            name: cleanName || "Happy Customer",
            stars: Math.min(5, Math.max(1, parseInt(rawStars, 10) || 5)),
            comment: cleanText,
            photo: typeof rawPhoto === "string" && rawPhoto.startsWith("data:image/") ? rawPhoto : "",
            date: new Date().toISOString(),
          };

          data.pendingReviews.unshift(await extractImagesToKV(env, slug, newReview));
          await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(data));
          await env.SHOP_DATA.put(rateKey, "1", { expirationTtl: 300 });

          return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 6. YOUTUBE LATEST COMMENTS (GET /s/<slug>/api/comments)
      if (subPath === "/api/comments" && request.method === "GET") {
        try {
          const testChannel = (url.searchParams.get("channel") || "").trim();
          const raw = testChannel ? null : await env.SHOP_DATA.get(`store:${slug}:data`);
          const data = raw ? JSON.parse(raw) : {};
          const rawInput = testChannel || (data.shopSettings?.youtubeChannelId || "").trim();
          if (!rawInput || !env.YOUTUBE_API_KEY) {
            return new Response(JSON.stringify({ comments: [] }), { headers: jsonHeaders });
          }

          const ytHost = atob("d3d3Lmdvb2dsZWFwaXMuY29t");
          let channelId = "";
          const ucMatch = rawInput.match(/(UC[a-zA-Z0-9_-]{22})/);

          if (ucMatch) {
            channelId = ucMatch[1];
          } else {
            const handleMatch = rawInput.match(/@([a-zA-Z0-9._-]+)/);
            const handle = handleMatch
              ? handleMatch[1]
              : rawInput.replace(/^https?:\/\/(www\.)?youtube\.com\//i, "").split(/[/?#]/)[0].replace(/^@/, "");

            if (handle) {
              const chUrl = new URL(`https://${ytHost}/youtube/v3/channels`);
              chUrl.searchParams.set("part", "id");
              chUrl.searchParams.set("forHandle", handle);
              chUrl.searchParams.set("key", env.YOUTUBE_API_KEY);

              const chRes = await fetch(chUrl.toString());
              const chData = await chRes.json();
              channelId = chData.items?.[0]?.id || "";
            }
          }

          if (!channelId) {
            return new Response(
              JSON.stringify({ comments: [], error: "Could not find that YouTube channel. Check the link or @handle in the editor!" }),
              { headers: jsonHeaders }
            );
          }

          const searchUrl = new URL(`https://${ytHost}/youtube/v3/search`);
          searchUrl.searchParams.set("part", "id");
          searchUrl.searchParams.set("channelId", channelId);
          searchUrl.searchParams.set("order", "date");
          searchUrl.searchParams.set("type", "video");
          searchUrl.searchParams.set("maxResults", "3");
          searchUrl.searchParams.set("key", env.YOUTUBE_API_KEY);

          const searchRes = await fetch(searchUrl.toString());
          const searchData = await searchRes.json();
          const videoIds = (searchData.items || []).map((i) => i.id?.videoId).filter(Boolean);

          for (const videoId of videoIds) {
            const commUrl = new URL(`https://${ytHost}/youtube/v3/commentThreads`);
            commUrl.searchParams.set("part", "snippet");
            commUrl.searchParams.set("videoId", videoId);
            commUrl.searchParams.set("maxResults", "20");
            commUrl.searchParams.set("order", "relevance");
            commUrl.searchParams.set("key", env.YOUTUBE_API_KEY);

            const commRes = await fetch(commUrl.toString());
            if (!commRes.ok) continue;
            const commData = await commRes.json();

            const comments = (commData.items || []).map((item) => {
              const snip = item.snippet?.topLevelComment?.snippet || {};
              return {
                author: snip.authorDisplayName || "Viewer",
                avatar: snip.authorProfileImageUrl || "",
                text: snip.textDisplay || snip.textOriginal || "",
                published: snip.publishedAt ? new Date(snip.publishedAt).toLocaleDateString() : "",
              };
            });

            if (comments.length > 0) {
              return new Response(JSON.stringify({ comments }), {
                headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=900" },
              });
            }
          }

          return new Response(JSON.stringify({ comments: [] }), { headers: jsonHeaders });
        } catch (e) {
          return new Response(JSON.stringify({ comments: [], error: e.message }), { headers: jsonHeaders });
        }
      }

      // 7. STORE OWNER SAAS SUBSCRIPTION ($30/mo) (POST /s/<slug>/api/subscribe)
      if (subPath === "/api/subscribe" && request.method === "POST") {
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
            return new Response(
              JSON.stringify({ error: "Subscription price ID (STRIPE_PRICE_ID_30MO) is not configured." }),
              { status: 500, headers: jsonHeaders }
            );
          }

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "subscription");
          params.append("line_items[0][price]", env.STRIPE_PRICE_ID_30MO);
          params.append("line_items[0][quantity]", "1");
          params.append("customer_email", meta.ownerEmail);
          params.append("metadata[store_slug]", slug);
          params.append("subscription_data[metadata][store_slug]", slug);
          params.append("success_url", `${url.origin}/${slug}?subscribed=true#admin`);
          params.append("cancel_url", `${url.origin}/${slug}#admin`);

          const stripeRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: params.toString(),
          });

          const session = await stripeRes.json();
          if (!stripeRes.ok) {
            return new Response(
              JSON.stringify({ error: session.error?.message || "Stripe billing error." }),
              { status: 400, headers: jsonHeaders }
            );
          }

          return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

           // 7B. PURCHASE GAME UNLOCK OR CUSTOM GAME (POST /s/<slug>/api/games/buy)
      if (subPath === "/api/games/buy" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });

          const body = await request.json().catch(() => ({}));
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
                    const effectiveCatalog = await getEffectiveGameCatalog(env);
          const { purchaseType, targetId, websiteUrl, holiday, baseGame } = body;
          let itemName = "";
          let priceCents = 0;

          if (purchaseType === "single_standard") {
            const g = effectiveCatalog.standard.find(x => x.id === targetId && !x.free && !x.comingSoon);
            if (!g) return new Response(JSON.stringify({ error: "This game is coming soon!" }), { status: 400, headers: jsonHeaders });
            itemName = `Mini-Game Unlock: ${g.label}`;
            priceCents = g.priceCents;
          } else if (purchaseType === "bundle_standard") {
            if (effectiveCatalog.standard.filter(x => !x.free && !x.comingSoon).length < 2) {
              return new Response(JSON.stringify({ error: "Full Arcade Bundle is coming soon!" }), { status: 400, headers: jsonHeaders });
            }
            itemName = effectiveCatalog.bundles.standard_all.label;
            priceCents = effectiveCatalog.bundles.standard_all.priceCents;
          } else if (purchaseType === "single_seasonal") {
            const g = effectiveCatalog.seasonal.find(x => x.id === targetId && !x.comingSoon);
            if (!g) return new Response(JSON.stringify({ error: "This seasonal game is coming soon!" }), { status: 400, headers: jsonHeaders });
            itemName = `Seasonal Mini-Game: ${g.label}`;
            priceCents = g.priceCents;
          } else if (purchaseType === "bundle_seasonal") {
            if (effectiveCatalog.seasonal.filter(x => !x.comingSoon).length < 2) {
              return new Response(JSON.stringify({ error: "All-Seasons VIP Bundle is coming soon!" }), { status: 400, headers: jsonHeaders });
            }
            itemName = effectiveCatalog.bundles.seasonal_all.label;
            priceCents = effectiveCatalog.bundles.seasonal_all.priceCents;
          } else if (purchaseType === "custom_standard") {
            if (effectiveCatalog.locked) return new Response(JSON.stringify({ error: "Custom games are coming soon!" }), { status: 400, headers: jsonHeaders });
            itemName = `${effectiveCatalog.custom.custom_standard.label}${baseGame ? ` (${baseGame})` : ""}`;
            priceCents = effectiveCatalog.custom.custom_standard.priceCents;
          } else if (purchaseType === "custom_seasonal") {
            if (effectiveCatalog.locked) return new Response(JSON.stringify({ error: "Custom seasonal games are coming soon!" }), { status: 400, headers: jsonHeaders });
            itemName = `${effectiveCatalog.custom.custom_seasonal.label}${baseGame ? ` (${baseGame})` : ""} - ${holiday || "Holiday"}`;
            priceCents = effectiveCatalog.custom.custom_seasonal.priceCents;
          } else {
            return new Response(JSON.stringify({ error: "Invalid selection." }), { status: 400, headers: jsonHeaders });
          }

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "payment");
          params.append("line_items[0][price_data][currency]", "usd");
          params.append("line_items[0][price_data][product_data][name]", itemName);
          params.append("line_items[0][price_data][unit_amount]", String(priceCents));
          params.append("line_items[0][quantity]", "1");
          params.append("customer_email", meta.ownerEmail);
          params.append("metadata[store_slug]", slug);
          params.append("metadata[purchase_type]", purchaseType);
          params.append("metadata[target_id]", targetId || "");
          params.append("metadata[base_game]", String(baseGame || "").slice(0, 60));
          params.append("metadata[website_url]", String(websiteUrl || "").slice(0, 200));
          params.append("metadata[holiday]", String(holiday || "").slice(0, 50));
          const isCustomOrder = purchaseType === "custom_standard" || purchaseType === "custom_seasonal";
          params.append("success_url", `${url.origin}/${slug}?game_unlocked=${isCustomOrder ? "custom" : "true"}#admin`);
          params.append("cancel_url", `${url.origin}/${slug}#admin`);
          const stripeRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: params.toString(),
          });

          const session = await stripeRes.json();
          if (!stripeRes.ok) {
            return new Response(JSON.stringify({ error: session.error?.message || "Stripe error." }), { status: 400, headers: jsonHeaders });
          }
          return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 8. STRIPE CONNECT EXPRESS ONBOARDING (POST /s/<slug>/api/stripe/connect)
      if (subPath === "/api/stripe/connect" && request.method === "POST") {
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
              return new Response(
                JSON.stringify({ error: acct.error?.message || "Failed to create Stripe Connect account." }),
                { status: 400, headers: jsonHeaders }
              );
            }
            accountId = acct.id;
            meta.stripeAccountId = accountId;
            await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
          }

          const linkParams = new URLSearchParams();
          linkParams.append("account", accountId);
          linkParams.append("refresh_url", `${url.origin}/${slug}#admin`);
          linkParams.append("return_url", `${url.origin}/${slug}?stripe_connected=true#admin`);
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
            return new Response(
              JSON.stringify({ error: link.error?.message || "Failed to create onboarding link." }),
              { status: 400, headers: jsonHeaders }
            );
          }

          return new Response(JSON.stringify({ url: link.url }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

            // 8B. CLAIM SINGLE-USE 48-HOUR GAME REWARD TOKEN (POST /s/<slug>/api/games/claim-reward)
      if (subPath === "/api/games/claim-reward" && request.method === "POST") {
        try {
          const [meta, rawData] = await Promise.all([
            loadStoreMeta(slug),
            env.SHOP_DATA.get(`store:${slug}:data`)
          ]);
          if (!meta || !isStorePlanActive(meta)) {
            return new Response(JSON.stringify({ error: "Store unavailable." }), { status: 403, headers: jsonHeaders });
          }
          const body = await request.json().catch(() => ({}));
          const gameId = String(body.gameId || "");
          const beatenLevel = Number(body.beatenLevel) || 0;

          const storeData = rawData ? JSON.parse(rawData) : {};
          const settings = normalizeShopSettings(storeData.shopSettings, meta.storeName);
          const toggles = settings.gameToggles || {};

          const order = (meta.customOrders || []).find(o => o.id === gameId && o.status === "delivered" && o.file && toggles[o.id] !== false);
          if (!order) {
            return new Response(JSON.stringify({ error: "This game promotion is no longer active." }), { status: 400, headers: jsonHeaders });
          }

          const rw = (settings.customGameRewards && settings.customGameRewards[gameId]) || settings.customGameReward || { code: "SAVE15", discountText: "15% OFF", winMessage: "Congrats! Use this code at checkout:", unlockLevel: 1 };
          const reqLevel = Math.min(3, Math.max(1, Number(rw.unlockLevel) || 1));
          if (beatenLevel < reqLevel) {
            return new Response(JSON.stringify({ error: `Beat Level ${reqLevel} to unlock this reward!` }), { status: 400, headers: jsonHeaders });
          }

          const rType = rw.rewardType === "digital_product" ? "digital_product" : "discount";
          const randSuffix = Math.floor(1000 + Math.random() * 9000);

          if (rType === "digital_product") {
            const products = Array.isArray(storeData.products) ? storeData.products : [];
            const giftProd = products.find(p => String(p.id) === String(rw.freeProductId) && p.productType === "digital");
            if (!giftProd) {
              return new Response(JSON.stringify({ error: "Selected digital prize is no longer available." }), { status: 400, headers: jsonHeaders });
            }
            const tokenCode = `GIFT-${randSuffix}`;
            await env.SHOP_DATA.put(
              `reward_token:${slug}:${tokenCode}`,
              JSON.stringify({
                rewardType: "digital_product",
                gameId,
                freeProductId: String(giftProd.id),
                freeProductName: giftProd.name,
                winMessage: rw.winMessage || "Congrats! Your free digital gift is in your basket:",
                createdAt: Date.now()
              }),
              { expirationTtl: 172800 }
            );
            return new Response(
              JSON.stringify({
                rewardType: "digital_product",
                code: tokenCode,
                freeProductId: String(giftProd.id),
                freeProductName: giftProd.name,
                discountText: "FREE " + giftProd.name,
                winMessage: rw.winMessage || "Congrats! Your free digital gift is in your basket:"
              }),
              { headers: jsonHeaders }
            );
          }

          const baseCode = String(rw.code || "SAVE15").trim().toUpperCase();
          const tokenCode = `${baseCode}-${randSuffix}`;

          await env.SHOP_DATA.put(
            `reward_token:${slug}:${tokenCode}`,
            JSON.stringify({
              rewardType: "discount",
              gameId,
              baseCode,
              discountText: rw.discountText || "15% OFF",
              winMessage: rw.winMessage || "Congrats! Use this code at checkout:",
              createdAt: Date.now()
            }),
            { expirationTtl: 172800 }
          );

          return new Response(
            JSON.stringify({
              rewardType: "discount",
              code: tokenCode,
              baseCode,
              discountText: rw.discountText || "15% OFF",
              winMessage: rw.winMessage || "Congrats! Use this code at checkout:"
            }),
            { headers: jsonHeaders }
          );
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 9. STOREFRONT CUSTOMER CHECKOUT (POST /s/<slug>/api/checkout)
      if (subPath === "/api/checkout" && request.method === "POST") {
        try {
          const [meta, rawData] = await Promise.all([
            loadStoreMeta(slug),
            env.SHOP_DATA.get(`store:${slug}:data`)
          ]);
          if (!meta || !isStorePlanActive(meta)) {
            return new Response(
              JSON.stringify({ error: "This storefront is currently unavailable." }),
              { status: 403, headers: jsonHeaders }
            );
          }
          if (!meta.stripeAccountId) {
            return new Response(
              JSON.stringify({ error: "The store owner has not finished connecting Stripe payouts yet." }),
              { status: 400, headers: jsonHeaders }
            );
          }

          const { items, promoCode, orderNote } = await request.json();
          if (!items || !Array.isArray(items) || items.length === 0) {
            return new Response(JSON.stringify({ error: "Your basket is empty." }), {
              status: 400,
              headers: jsonHeaders,
            });
          }
          const cleanOrderNote = String(orderNote || "").trim().slice(0, 300);
          const storeData = rawData ? JSON.parse(rawData) : {};
          const products = Array.isArray(storeData.products) ? storeData.products : [];
          const settings = normalizeShopSettings(storeData.shopSettings, meta.storeName);

                    const toggles = settings.gameToggles || {};
          const cleanPromo = String(promoCode || "").trim().toUpperCase();
          let discountPct = 0;
          let activeTokenRecord = null;

                    let freeGiftProductId = "";

          if (cleanPromo) {
            const rawToken = await env.SHOP_DATA.get(`reward_token:${slug}:${cleanPromo}`);
            if (rawToken) {
              const tok = JSON.parse(rawToken);
              const stillActiveOrder = Array.isArray(meta.customOrders)
                ? meta.customOrders.find(o => o.id === tok.gameId && o.status === "delivered" && o.file && toggles[o.id] !== false)
                : null;
              const currentRw = stillActiveOrder
                ? ((settings.customGameRewards && settings.customGameRewards[tok.gameId]) || settings.customGameReward || {})
                : null;

              if (stillActiveOrder && tok.rewardType === "digital_product" && currentRw?.rewardType === "digital_product" && String(currentRw.freeProductId) === String(tok.freeProductId)) {
                freeGiftProductId = String(tok.freeProductId);
                activeTokenRecord = tok;
              } else if (stillActiveOrder) {
                const currentBaseCode = currentRw ? String(currentRw.code || "").trim().toUpperCase() : "";
                if (currentBaseCode && currentBaseCode === tok.baseCode) {
                  const pctMatch = String(currentRw.discountText || tok.discountText || "").match(/(\d+(?:\.\d+)?)/);
                  if (pctMatch) {
                    discountPct = Math.min(90, Math.max(1, Number(pctMatch[1])));
                    activeTokenRecord = tok;
                  }
                }
              }
            }
          }

          const productMap = new Map(products.map((p) => [String(p.id), p]));
          const validatedItems = [];
          let subtotalCents = 0;

          for (const reqItem of items) {
            const dbProd = productMap.get(String(reqItem.id));
            if (!dbProd) {
              return new Response(
                JSON.stringify({ error: `Item "${reqItem.name || "Unknown"}" is no longer available.` }),
                { status: 400, headers: jsonHeaders }
              );
            }
            const isDigital = dbProd.productType === "digital";
            const isWonFreeGift = isDigital && freeGiftProductId && String(dbProd.id) === freeGiftProductId;
            const qty = isDigital ? 1 : Math.max(1, Math.floor(Number(reqItem.qty) || 1));
            if (!isDigital) {
              const availableStock = Number(dbProd.stock) || 0;
              if (qty > availableStock) {
                return new Response(
                  JSON.stringify({ error: `Only ${availableStock} left in stock for "${dbProd.name}".` }),
                  { status: 400, headers: jsonHeaders }
                );
              }
            }
            const unitAmountCents = isWonFreeGift ? 0 : Math.round(Math.max(0.5, Number(dbProd.price) || 0) * 100);
            subtotalCents += unitAmountCents * qty;
            validatedItems.push({
              id: String(dbProd.id),
              name: isWonFreeGift ? `Free Game Prize: ${dbProd.name}` : dbProd.name,
              qty,
              isDigital,
              isWonFreeGift,
              digitalFileId: isDigital ? (dbProd.digitalFileId || "") : "",
              digitalFileName: isDigital ? (dbProd.digitalFileName || dbProd.name) : "",
              unitAmountCents,
              image: dbProd.image && dbProd.image.startsWith("http") ? dbProd.image : "",
            });
          }

          if (subtotalCents < 50) {
            return new Response(
              JSON.stringify({ error: "Please add at least one paid item to your basket to claim your free digital prize at checkout!" }),
              { status: 400, headers: jsonHeaders }
            );
          }

          if (discountPct > 0) {
            subtotalCents = 0;
            for (const item of validatedItems) {
              if (!item.isWonFreeGift) {
                item.unitAmountCents = Math.max(50, Math.round(item.unitAmountCents * (1 - discountPct / 100)));
                item.name = `${item.name} (${discountPct}% Off - ${cleanPromo})`;
              }
              subtotalCents += item.unitAmountCents * item.qty;
            }
          }

          const hasPhysicalItems = validatedItems.some(i => !i.isDigital);
          const physicalSubtotalCents = validatedItems.filter(i => !i.isDigital).reduce((s, i) => s + i.unitAmountCents * i.qty, 0);
          const freeThresholdCents = Math.round(Number(settings.freeShippingThreshold ?? 50) * 100);
          const flatRateCents = Math.round(Number(settings.flatShippingRate ?? 6) * 100);
          const shippingCents = (!hasPhysicalItems || freeThresholdCents === 0 || physicalSubtotalCents >= freeThresholdCents) ? 0 : flatRateCents;

          const CURRENCY_BY_COUNTRY = {
            GB: "gbp", US: "usd", CA: "cad", AU: "aud", NZ: "nzd",
            IE: "eur", AT: "eur", BE: "eur", BG: "bgn", HR: "eur",
            CY: "eur", CZ: "czk", DK: "dkk", EE: "eur", FI: "eur",
            FR: "eur", DE: "eur", GI: "gip", GR: "eur", HK: "hkd",
            HU: "huf", IT: "eur", JP: "jpy", LV: "eur", LI: "chf",
            LT: "eur", LU: "eur", MY: "myr", MT: "eur", MX: "mxn",
            NL: "eur", NO: "nok", PL: "pln", PT: "eur", RO: "ron",
            SG: "sgd", SK: "eur", SI: "eur", ES: "eur", SE: "sek",
            CH: "chf", TH: "thb", AE: "aed"
          };
          const storeCurrency = CURRENCY_BY_COUNTRY[(settings.shippingCountry || "US").toUpperCase()] || "usd";

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "payment");

          const homeCountry = (settings.shippingCountry || "US").toUpperCase();
          if (hasPhysicalItems) {
            if (settings.internationalShipping) {
              const WORLD_COUNTRIES = [
                "US", "GB", "CA", "AU", "NZ", "IE", "FR", "DE", "ES", "IT",
                "NL", "BE", "AT", "PT", "SE", "NO", "DK", "FI", "CH", "PL",
                "CZ", "GR", "HU", "RO", "BG", "HR", "SK", "SI", "EE", "LV",
                "LT", "LU", "MT", "CY", "GI", "JP", "SG", "HK", "MY", "TH",
                "AE", "MX"
              ];
              const orderedCountries = [homeCountry, ...WORLD_COUNTRIES.filter(c => c !== homeCountry)];
              orderedCountries.forEach((code, idx) => {
                params.append(`shipping_address_collection[allowed_countries][${idx}]`, code);
              });
            } else {
              params.append("shipping_address_collection[allowed_countries][0]", homeCountry);
            }
          }

          validatedItems.forEach((item, index) => {
            params.append("line_items[" + index + "][price_data][currency]", storeCurrency);
            params.append(`line_items[${index}][price_data][product_data][name]`, item.name);
            if (item.image) {
              params.append(`line_items[${index}][price_data][product_data][images][0]`, item.image);
            }
            params.append(`line_items[${index}][price_data][unit_amount]`, String(item.unitAmountCents));
            params.append(`line_items[${index}][quantity]`, String(item.qty));
          });

          const shipIndex = validatedItems.length;
          params.append("line_items[" + shipIndex + "][price_data][currency]", storeCurrency);
          params.append(
            `line_items[${shipIndex}][price_data][product_data][name]`,
            shippingCents === 0 ? "Free Standard Shipping" : "Standard Shipping & Handling"
          );
          params.append(`line_items[${shipIndex}][price_data][unit_amount]`, String(shippingCents));
          params.append(`line_items[${shipIndex}][quantity]`, "1");

          params.append(
            "metadata[order_items]",
            JSON.stringify(validatedItems.map((i) => ({
              id: i.id,
              name: i.name,
              qty: i.qty,
              isDigital: i.isDigital,
              digitalFileId: i.digitalFileId,
              digitalFileName: i.digitalFileName
            })))
          );
          params.append("metadata[store_slug]", slug);
          if (cleanOrderNote) {
            params.append("metadata[order_note]", cleanOrderNote);
          }
          if (activeTokenRecord && cleanPromo) {
            params.append("metadata[promo_token]", cleanPromo);
            params.append("metadata[promo_base_code]", activeTokenRecord.baseCode);
          }
            params.append(
            "success_url",
            `${url.origin}/${slug}?success=true&session_id={CHECKOUT_SESSION_ID}`
          );
          params.append("cancel_url", `${url.origin}/${slug}?canceled=true`);

          const stripeRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
              "Stripe-Account": meta.stripeAccountId,
            },
            body: params.toString(),
          });

          const session = await stripeRes.json();
          if (!stripeRes.ok) {
            return new Response(
              JSON.stringify({ error: session.error?.message || "Stripe checkout error." }),
              { status: 400, headers: jsonHeaders }
            );
          }

          return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 9A. ADMIN FETCH PRIVATE DIGITAL FILE FOR MULTI-PAGE PREVIEW (POST /s/<slug>/api/admin/get-digital)
      if (subPath === "/api/admin/get-digital" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          const body = await request.json().catch(() => ({}));
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const fileId = String(body.fileId || "");
          const r2File = await env.MEDIA_BUCKET.get(`digital/${slug}/${fileId}`);
          if (!r2File) return new Response(JSON.stringify({ error: "File not found." }), { status: 404, headers: jsonHeaders });
          const buf = await r2File.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = "";
          for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
          const mime = r2File.httpMetadata?.contentType || "application/octet-stream";
          return new Response(JSON.stringify({
            fileName: r2File.customMetadata?.fileName || "digital-product",
            mime,
            dataUrl: `data:${mime};base64,${btoa(binary)}`
          }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 9B. UPLOAD PRIVATE DIGITAL FILE TO R2 (POST /s/<slug>/api/admin/upload-digital)
      if (subPath === "/api/admin/upload-digital" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          const body = await request.json();
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const { fileName, mime, dataUrl } = body;
          if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
            return new Response(JSON.stringify({ error: "Invalid file data." }), { status: 400, headers: jsonHeaders });
          }
          const fileId = `dig_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
          const cleanName = String(fileName || "digital-product").slice(0, 120);
          const cleanMime = String(mime || "application/octet-stream").slice(0, 80);
          const { bytes } = dataUrlToBinary(dataUrl);
          await env.MEDIA_BUCKET.put(`digital/${slug}/${fileId}`, bytes, {
            httpMetadata: { contentType: cleanMime },
            customMetadata: { fileName: cleanName }
          });
          return new Response(JSON.stringify({ success: true, fileId, fileName }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 10. CONFIRM ORDER STOCK DEDUCTION & RECENT ORDERS LOG (POST /s/<slug>/api/confirm-order)
      if (subPath === "/api/confirm-order" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta || !meta.stripeAccountId) {
            return new Response(JSON.stringify({ ok: false }), { status: 400, headers: jsonHeaders });
          }

          const { sessionId } = await request.json();
          if (!sessionId) {
            return new Response(JSON.stringify({ ok: false }), { status: 400, headers: jsonHeaders });
          }

           const alreadyProcessed = await env.SHOP_DATA.get(`processed_order:${slug}:${sessionId}`);
          if (alreadyProcessed) {
            const cached = alreadyProcessed !== "1" ? JSON.parse(alreadyProcessed) : {};
            let dls = cached.downloads || [];
            if (dls.length === 0) {
              const rawStore = await env.SHOP_DATA.get(`store:${slug}:data`);
              const parsedStore = rawStore ? JSON.parse(rawStore) : {};
              const matchedOrder = (parsedStore.recentOrders || []).find(o => o.id === sessionId);
              if (matchedOrder && Array.isArray(matchedOrder.downloads)) dls = matchedOrder.downloads;
            }
            return new Response(JSON.stringify({ ok: true, alreadyProcessed: true, downloads: dls }), { headers: jsonHeaders });
          }
          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const stripeRes = await fetch(
            `https://${stripeHost}/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
            {
              headers: {
                "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                "Stripe-Account": meta.stripeAccountId,
              },
            }
          );
          const session = await stripeRes.json();

             if (stripeRes.ok && session.payment_status === "paid" && session.metadata?.order_items) {
            const orderItems = JSON.parse(session.metadata.order_items);
            const downloads = await recordAndDeductOrderOnce(env, slug, session, orderItems, url.origin);
            return new Response(JSON.stringify({ ok: true, updated: true, downloads }), { headers: jsonHeaders });
          }

          return new Response(JSON.stringify({ ok: false }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }
    }

    // =========================================================================
    // G. STATIC ASSET & SPA PAGE ROUTING
    // =========================================================================
    if (slug && (subPath === "/" || subPath === "")) {
      const meta = await loadStoreMeta(slug);
      if (!meta) {
        return Response.redirect(`${url.origin}/?notfound=${encodeURIComponent(slug)}`, 302);
      }
      return env.ASSETS.fetch(new Request(`${url.origin}/index.html`, request));
    }

    if (url.pathname === "/" || url.pathname === "") {
      return env.ASSETS.fetch(new Request(`${url.origin}/landing.html`, request));
    }

    return env.ASSETS.fetch(request);
  },
};

async function recordAndDeductOrderOnce(env, slug, session, orderItems, origin = "") {
  const sessionId = session.id;
  const lockKey = `processed_order:${slug}:${sessionId}`;
  const existing = await env.SHOP_DATA.get(lockKey);
  if (existing) {
    return existing !== "1" ? (JSON.parse(existing).downloads || []) : [];
  }

  const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
  if (!raw) return [];

  const usedToken = session.metadata?.promo_token;
  const usedBaseCode = session.metadata?.promo_base_code;
  const buyerEmail = String(session.customer_details?.email || "").trim().toLowerCase();
  if (usedToken) {
    await env.SHOP_DATA.delete(`reward_token:${slug}:${usedToken}`);
  }
  if (usedBaseCode && buyerEmail) {
    await env.SHOP_DATA.put(`used_promo:${slug}:${usedBaseCode}:${buyerEmail}`, "1", { expirationTtl: 7776000 });
  }

  const data = JSON.parse(raw);
  const downloads = [];
  if (Array.isArray(data.products)) {
    for (const ordered of orderItems) {
      const prod = data.products.find((p) => String(p.id) === String(ordered.id));
      if (prod && prod.productType !== "digital" && prod.stock !== undefined && prod.stock !== "") {
        prod.stock = Math.max(0, Number(prod.stock) - Number(ordered.qty || 1));
      }
      const fileId = ordered.digitalFileId || (prod && prod.digitalFileId);
      if ((ordered.isDigital || (prod && prod.productType === "digital")) && fileId) {
        const token = `${Date.now()}_${crypto.randomUUID().slice(0, 12)}`;
          await env.SHOP_DATA.put(
          `dl_token:${slug}:${token}`,
          JSON.stringify({ fileId, sessionId })
        );
          downloads.push({
          productId: String(ordered.id),
          name: (prod && prod.name) ? prod.name : (ordered.digitalFileName || ordered.name),
         url: `/${slug}/download/${token}`
        });
      }
    }
  }

  if (!Array.isArray(data.recentOrders)) data.recentOrders = [];
  const shipping = session.collected_information?.shipping_details || session.shipping_details || {};
  const hasPhysical = orderItems.some((i) => !i.isDigital);
  const addr = hasPhysical ? (shipping.address || session.customer_details?.address || {}) : {};
  const addrLines = addr.line1
    ? [
        addr.line1,
        addr.line2,
        [addr.city, addr.state, addr.postal_code].filter(Boolean).join(", "),
        addr.country,
      ].filter(Boolean).join("\n")
    : "";

  data.recentOrders.unshift({
    id: sessionId,
    date: new Date((session.created || Math.floor(Date.now() / 1000)) * 1000).toISOString(),
    customerName: shipping.name || session.customer_details?.name || "Customer",
    customerEmail: session.customer_details?.email || "",
    shippingAddress: addrLines,
    orderNote: session.metadata?.order_note || "",
    total: (session.amount_total || 0) / 100,
    items: orderItems.map((i) => `${i.qty}x ${i.name || i.id}`),
    downloads,
    isDigitalOrder: downloads.length > 0 && orderItems.every(i => i.isDigital),
    packed: false,
  });

  await env.SHOP_DATA.put(lockKey, JSON.stringify({ downloads }), { expirationTtl: 2592000 });
  await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(data));

  const metaRaw = await env.SHOP_DATA.get(`store:${slug}:meta`);
  const meta = metaRaw ? JSON.parse(metaRaw) : null;
  const ownerRecipient = (meta?.ownerEmail || data.shopSettings?.contactEmail || "").trim();
  const storeName = data.shopSettings?.storeName || meta?.storeName || slug;
  const baseUrl = origin || env.SITE_URL || "";

  if (ownerRecipient) {
    const orderTotal = ((session.amount_total || 0) / 100).toFixed(2);
    const currencyCode = (session.currency || "usd").toUpperCase();
    const itemsListHtml = orderItems
      .map((i) => `<li>${i.qty}x ${i.name || i.id}</li>`)
      .join("");
    const noteHtml = session.metadata?.order_note
      ? `<p style="background:#fff0f5;padding:10px;border-radius:8px;border:1px solid #f8dce4;"><strong>Customer Note:</strong> ${session.metadata.order_note}</p>`
      : "";
    const shipHtml = addrLines
      ? `<p><strong>Shipping Address:</strong><br>${addrLines.replace(/\n/g, "<br>")}</p>`
      : `<p><em>Digital-only order (no shipping required).</em></p>`;

    await sendEmail(env, {
      to: ownerRecipient,
      subject: `New Order on ${storeName}! (${currencyCode} ${orderTotal})`,
      html: `
        <div style="font-family:sans-serif;max-width:500px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
          <h2 style="color:#d85a82;margin-top:0;">You Made a Sale!</h2>
          <p><strong>Customer:</strong> ${shipping.name || session.customer_details?.name || "Customer"} (${buyerEmail || "No email"})</p>
          <p><strong>Total Paid:</strong> ${currencyCode} ${orderTotal}</p>
          <p><strong>Items Ordered:</strong></p>
          <ul>${itemsListHtml}</ul>
          ${noteHtml}
          ${shipHtml}
          ${baseUrl ? `<p style="margin-top:20px;"><a href="${baseUrl}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Open Store Editor</a></p>` : ""}
        </div>
      `,
    });
  }

    if (buyerEmail) {
    if (ownerRecipient) {
      await new Promise((r) => setTimeout(r, 650));
    }
    const orderTotal = ((session.amount_total || 0) / 100).toFixed(2);
    const currencyCode = (session.currency || "usd").toUpperCase();
    const shortOrderNum = String(sessionId || "").slice(-8).toUpperCase();
    const customerFirstName = String(shipping.name || session.customer_details?.name || "there").trim().split(/\s+/)[0];

    const itemsListHtml = orderItems
      .map((i) => `<li style="margin-bottom:6px;color:#3a2e32;"><strong>${i.qty}x</strong> ${i.name || i.id}</li>`)
      .join("");

    const noteHtml = session.metadata?.order_note
      ? `<div style="background:#fff9fb;border:1px solid #f8dce4;border-radius:10px;padding:10px 12px;margin:14px 0;font-size:13px;color:#3a2e32;">
           <strong style="color:#d85a82;">Your Order Note:</strong> ${session.metadata.order_note}
         </div>`
      : "";

    const shipConfirmHtml = addrLines
      ? `<div style="background:#ffffff;border:1px solid #f8dce4;border-radius:12px;padding:12px 14px;margin:14px 0;">
           <div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.06em;color:#b76e79;margin-bottom:4px;">Shipping To</div>
           <div style="font-size:13.5px;color:#3a2e32;line-height:1.5;">${addrLines.replace(/\n/g, "<br>")}</div>
           <div style="font-size:12px;color:#7a666d;margin-top:6px;">We're carefully packing your items and will get them on the way soon!</div>
         </div>`
      : "";

    const downloadsHtml = downloads.length > 0
      ? `<div style="background:#ffffff;border:1.5px dashed #d85a82;border-radius:14px;padding:16px;margin:16px 0;text-align:center;">
           <div style="font-size:14px;font-weight:bold;color:#d85a82;margin-bottom:4px;">Your Digital items Are Ready!</div>
            <div style="font-size:12.5px;color:#7a666d;margin-bottom:14px;">Tap below to download your files anytime:</div>
           ${downloads.map((d) => `
             <div style="margin-bottom:10px;">
               <a href="${baseUrl}${d.url}" style="display:inline-block;background:linear-gradient(135deg,#d85a82,#b76e79);background-color:#d85a82;color:#ffffff;padding:11px 22px;border-radius:99px;text-decoration:none;font-weight:bold;font-size:13.5px;">
                 Download ${d.name}
               </a>
             </div>`).join("")}
         </div>`
      : "";

    await sendEmail(env, {
      to: buyerEmail,
      subject: `Order Confirmed! Thank you for supporting ${storeName} (#${shortOrderNum})`,
      html: `
        <div style="font-family:'Poppins',Helvetica,Arial,sans-serif;max-width:520px;margin:20px auto;background:#ffffff;border:2px solid #f8dce4;border-radius:24px;padding:6px;">
          <div style="background:#fdf6f8;border:2px dashed #f8dce4;border-radius:19px;padding:24px 20px;color:#3a2e32;">
            <div style="text-align:center;margin-bottom:16px;">
              <span style="display:inline-block;background:#ffffff;border:1px solid #f8dce4;color:#b76e79;font-size:11px;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;padding:4px 12px;border-radius:99px;">
                Order #${shortOrderNum}
              </span>
              <h2 style="font-family:Georgia,serif;color:#d85a82;font-size:24px;margin:10px 0 4px;">Thank You, ${customerFirstName}!</h2>
              <p style="font-size:14px;color:#7a666d;margin:0;">Your order with <strong style="color:#3a2e32;">${storeName}</strong> is confirmed!</p>
            </div>

            <div style="background:#ffffff;border:1px solid #f8dce4;border-radius:14px;padding:14px 16px;margin-bottom:14px;">
              <div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.06em;color:#b76e79;margin-bottom:8px;">Order Summary</div>
              <ul style="padding-left:18px;margin:0 0 12px;font-size:13.5px;">${itemsListHtml}</ul>
              <div style="border-top:1px dashed #f8dce4;padding-top:10px;display:flex;justify-content:space-between;font-size:14.5px;font-weight:bold;">
                <span>Total Paid:</span>
                <span style="color:#d85a82;">${currencyCode} ${orderTotal}</span>
              </div>
            </div>

            ${noteHtml}
            ${shipConfirmHtml}
            ${downloadsHtml}

            <div style="text-align:center;margin-top:20px;padding-top:14px;border-top:1px solid #f8dce4;">
              <p style="font-size:12.5px;font-style:italic;color:#7a666d;margin:0 0 12px;">
                Thank you so much for supporting my small business!
              </p>
              ${baseUrl ? `<a href="${baseUrl}/${slug}" style="display:inline-block;background:#ffffff;border:1.5px solid #d85a82;color:#d85a82;padding:8px 18px;border-radius:99px;text-decoration:none;font-size:12.5px;font-weight:bold;">Visit ${storeName}</a>` : ""}
            </div>
          </div>
        </div>
      `,
    });
  }
  return downloads;
}

