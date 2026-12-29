async function sendEmail(env, { to, subject, html, replyTo }) {
  if (!env.RESEND_API_KEY || !to) return false;
  const from = env.EMAIL_FROM || "Boutique Store <onboarding@resend.dev>";
  const payload = { from, to, subject, html };
  if (replyTo) payload.reply_to = replyTo;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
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

              // 5 Universal Rotating Game Slots — swap any slot's label & .html file anytime in /platform-admin!
    const GAME_CATALOG = {
      standard: [
        { id: "game-slot-1", legacyId: "game-scratch",    slotNum: 1, label: "Scratch",        file: "/cashcatch.html", width: 315, height: 435, free: true,  priceCents: 0,   comingSoon: false },
        { id: "game-slot-2", legacyId: "game-cashcatch",  slotNum: 2, label: "Cash Catch",     file: "/cashcatch.html", width: 315, height: 435, free: true,  priceCents: 0,   comingSoon: false },
        { id: "game-slot-3", legacyId: "game-queenmatch", slotNum: 3, label: "Queen Match",    file: "/cashcatch.html", width: 315, height: 435, free: false, priceCents: 700, comingSoon: false },
        { id: "game-slot-4", legacyId: "game-snoopy",     slotNum: 4, label: "Snoopy",         file: "/cashcatch.html", width: 315, height: 435, free: false, priceCents: 700, comingSoon: false },
        { id: "game-slot-5", legacyId: "game-binder",     slotNum: 5, label: "Binder Stacker", file: "/cashcatch.html", width: 315, height: 435, free: false, priceCents: 700, comingSoon: false }
      ],
      seasonal: [],
      bundles: {
        standard_all: { label: "Full 5-Slot Rotating Arcade Bundle", priceCents: 1500 }
      },
      custom: {
        custom_standard: { label: "Custom Branded Game", priceCents: 3500 },
        custom_seasonal: { label: "Custom Seasonal Game", priceCents: 4500 }
      }
    };

    const FREE_THEME_IDS = new Set(["pink", "minimal"]);
    const ALL_CORE_THEME_IDS = ["pink", "minimal", "slate", "forest", "obsidian", "valentine", "halloween", "christmas"];

    function getStoreUnlockedSlotIds(meta, isPro) {
      if (isPro) return GAME_CATALOG.standard.map((g) => g.id);
      const saved = new Set(meta.unlockedGames || []);
      return GAME_CATALOG.standard
        .filter((g) => g.free || saved.has(g.id) || (g.legacyId && saved.has(g.legacyId)))
        .map((g) => g.id);
    }

    async function getEffectiveGameCatalog(env) {
      const [overridesRaw, legacyLockRaw] = await Promise.all([
        env.SHOP_DATA.get("platform:game_overrides"),
        env.SHOP_DATA.get("platform:games_locked")
      ]);
      const overrides = overridesRaw ? JSON.parse(overridesRaw) : {};
      const legacyLocked = legacyLockRaw === "true";

      const standard = GAME_CATALOG.standard.map((g) => {
        const ov = overrides[g.id] || overrides[g.legacyId] || {};
        const file = (typeof ov.file === "string" && ov.file.trim())
          ? (ov.file.trim().startsWith("/") ? ov.file.trim() : "/" + ov.file.trim())
          : g.file;
        const label = (typeof ov.label === "string" && ov.label.trim()) ? ov.label.trim() : g.label;
        const isLive = g.free ? true : (ov.live !== undefined ? Boolean(ov.live) : !legacyLocked);
        return { ...g, label, file, comingSoon: !isLive };
      });

      const customLive = overrides._customGamesLive !== undefined ? Boolean(overrides._customGamesLive) : !legacyLocked;
      const bundles = {
        standard_all: {
          ...GAME_CATALOG.bundles.standard_all,
          ...(Number(overrides._bundleStandardCents) > 0 ? { priceCents: Number(overrides._bundleStandardCents) } : {})
        }
      };

      return { ...GAME_CATALOG, bundles, locked: !customLive, standard, seasonal: [] };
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

        async function pbkdf2Hex(password, saltHex) {
      const enc = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey(
        "raw",
        enc.encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
      );
      const bits = await crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          salt: enc.encode(saltHex),
          iterations: 100000,
          hash: "SHA-256",
        },
        keyMaterial,
        256
      );
      return toHex(bits);
    }

    async function hashPassword(password, saltHex) {
      const salt = saltHex || toHex(crypto.getRandomValues(new Uint8Array(16)));
      const digest = await pbkdf2Hex(password, salt);
      return `pbkdf2:${salt}:${digest}`;
    }

    async function verifyPassword(password, storedHash) {
      if (!storedHash || !storedHash.includes(":")) return false;
      if (storedHash.startsWith("pbkdf2:")) {
        const [, salt, expected] = storedHash.split(":");
        const actual = await pbkdf2Hex(password, salt);
        return timingSafeEqual(actual, expected);
      }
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
      return `bd_session_${slug}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=14400${secureFlag}`;
    }

     function clearSessionCookie(slug, isSecure) {
      const secureFlag = isSecure ? "; Secure" : "";
      return `bd_session_${slug}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureFlag}`;
    }

    async function signMemberToken(slug, email, tier, expMs, secret) {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const payload = `${slug}:${email}:${tier}:${expMs}`;
      const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
      return `${btoa(email)}.${tier}.${expMs}.${toHex(sig)}`;
    }

    async function verifyMemberToken(slug, token, secret) {
      if (!token || !secret) return null;
      const parts = token.split(".");
      if (parts.length !== 4) return null;
      const [b64Email, tierStr, expStr, sigHex] = parts;
      const expMs = Number(expStr);
      const tier = Number(tierStr);
      if (!Number.isFinite(expMs) || Date.now() > expMs || tier < 1 || tier > 5) return null;
      let email = "";
      try { email = atob(b64Email); } catch (e) { return null; }
      const expected = await signMemberToken(slug, email, tier, expMs, secret);
      return timingSafeEqual(token, expected) ? { email, tier } : null;
    }

    function buildMemberCookie(slug, token, isSecure) {
      const secureFlag = isSecure ? "; Secure" : "";
      return `vip_session_${slug}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secureFlag}`;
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
      "s", "terms", "privacy", "contact", "about", "pricing", "robots", "sitemap", "favicon",
      "fun"
    ]);

        function isStorePlanActive(meta) {
      return Boolean(meta);
    }

     function isStorePro(meta) {
      if (!meta) return false;
      const promoActive = Boolean(meta.trialEndsAt && new Date(meta.trialEndsAt).getTime() > Date.now());
      return Boolean(meta.planStatus === "active" || meta.isVipFree || promoActive);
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
        } else if (
          typeof v === "string" &&
        /^https:\/\/([a-z0-9-]+\.)?(etsystatic\.com|ko-fi\.com)\//i.test(v)
        ) {
          try {
            const imgRes = await fetch(v, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "image/png,image/webp,image/*,*/*" } });
            if (imgRes.ok) {
              const id = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
              const mime = imgRes.headers.get("Content-Type") || "image/jpeg";
              const bytes = await imgRes.arrayBuffer();
              await env.MEDIA_BUCKET.put(`img/${slug}/${id}`, bytes, {
                httpMetadata: { contentType: mime }
              });
              out[k] = `/${slug}/img/${id}`;
            } else {
              out[k] = v;
            }
          } catch (e) {
            out[k] = v;
          }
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
    // PLATFORM FEEDBACK FORM (POST /api/feedback)
    // =========================================================================
    if (url.pathname === "/api/feedback" && request.method === "POST") {
      try {
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const fbLimitKey = `fb_limit:${ip}`;
        if (await env.SHOP_DATA.get(fbLimitKey)) {
          return new Response(
            JSON.stringify({ error: "Please wait a few minutes before sending another note." }),
            { status: 429, headers: jsonHeaders }
          );
        }

        const body = await request.json();
        const token = body.turnstileToken;
        if (!token) {
          return new Response(
            JSON.stringify({ error: "Please complete the security check." }),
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
            JSON.stringify({ error: "Security check failed. Please try again." }),
            { status: 403, headers: jsonHeaders }
          );
        }

        const senderEmail = String(body.email || "").trim().slice(0, 120);
        const message = String(body.message || "").replace(/<[^>]*>?/gm, "").trim().slice(0, 2000);
        if (!message) {
          return new Response(
            JSON.stringify({ error: "Please enter a message." }),
            { status: 400, headers: jsonHeaders }
          );
        }

        await sendEmail(env, {
          to: env.ADMIN_EMAIL,
          replyTo: senderEmail.includes("@") ? senderEmail : undefined,
          subject: "New MyLittleShopPage Feedback",
          html: `
            <div style="font-family:sans-serif;max-width:500px;padding:20px;border:1px solid #f8dce4;border-radius:14px;">
              <h3 style="color:#d85a82;margin-top:0;">New Platform Feedback</h3>
              <p><strong>From:</strong> ${senderEmail || "Anonymous"}</p>
              <p style="white-space:pre-line;background:#fdf6f8;padding:12px;border-radius:8px;">${message}</p>
            </div>
          `,
        });

                await env.SHOP_DATA.put(fbLimitKey, "1", { expirationTtl: 300 });
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // PUBLIC NEWEST SHOPS DIRECTORY FEED (GET /api/public/shops)
    // =========================================================================
    if (url.pathname === "/api/public/shops" && request.method === "GET") {
      try {
        const [dirCfgRaw, keyList] = await Promise.all([
          env.SHOP_DATA.get("platform:directory_config"),
          env.SHOP_DATA.list({ prefix: "store:" })
        ]);
        const dirCfg = dirCfgRaw ? JSON.parse(dirCfgRaw) : { proOnly: false, flagshipSlug: "" };
        const metaKeys = keyList.keys.filter(k => k.name.endsWith(":meta"));

        const shops = (await Promise.all(metaKeys.map(async (k) => {
          const mRaw = await env.SHOP_DATA.get(k.name);
          if (!mRaw) return null;
          const m = JSON.parse(mRaw);
          if (m.hideFromDirectory) return null;
          if (dirCfg.flagshipSlug && m.slug === dirCfg.flagshipSlug) return null;
          if (dirCfg.proOnly && !isStorePro(m)) return null;

          const dRaw = await env.SHOP_DATA.get(`store:${m.slug}:data`);
          const d = dRaw ? JSON.parse(dRaw) : {};
          const s = normalizeShopSettings(d.shopSettings, m.storeName);
          if (s.hideFromDirectory) return null;

          const realThumbs = (Array.isArray(d.products) ? d.products : [])
            .filter(p => (p.category || "").trim().toUpperCase() !== "HIDE" && p.image && !p.image.includes("placehold.co"))
            .slice(0, 3)
            .map(p => p.image);

          if (realThumbs.length === 0) return null;

          return {
            slug: m.slug,
            storeName: s.storeName || m.storeName,
            theme: s.siteTheme || "pink",
            bio: (s.welcomeText || "").slice(0, 110),
            thumbs: realThumbs,
            createdAt: m.createdAt || ""
          };
        }))).filter(Boolean).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

        let flagship = null;
        if (dirCfg.flagshipSlug) {
          const fMeta = await loadStoreMeta(dirCfg.flagshipSlug);
          if (fMeta) {
            const fdRaw = await env.SHOP_DATA.get(`store:${fMeta.slug}:data`);
            const fd = fdRaw ? JSON.parse(fdRaw) : {};
            const fs = normalizeShopSettings(fd.shopSettings, fMeta.storeName);
            flagship = {
              slug: fMeta.slug,
              storeName: fs.storeName || fMeta.storeName,
              bio: (fs.welcomeText || "").slice(0, 140)
            };
          }
        }

        return new Response(JSON.stringify({ shops, flagship, proOnly: Boolean(dirCfg.proOnly) }), {
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" }
        });
      } catch (err) {
        return new Response(JSON.stringify({ shops: [], flagship: null }), { headers: jsonHeaders });
      }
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

        const meta = {
          slug,
          storeName,
          ownerEmail: email,
          country,
          passwordHash,
          planStatus: "free",
          trialEndsAt: "",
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
              meta.trialEndsAt = "";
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
              const liveCatalog = await getEffectiveGameCatalog(env);
              if (!Array.isArray(meta.unlockedGames)) meta.unlockedGames = [];
              const addUnlock = (id) => {
                if (!meta.unlockedGames.includes(id)) meta.unlockedGames.push(id);
              };

                            if (purchaseType === "single_theme" || purchaseType === "bundle_themes") {
                if (!Array.isArray(meta.unlockedThemes)) meta.unlockedThemes = [];
                const themesRaw = await env.SHOP_DATA.get("platform:custom_themes");
                const allCustomThemes = themesRaw ? JSON.parse(themesRaw) : {};
                if (purchaseType === "single_theme" && targetId) {
                  if (!meta.unlockedThemes.includes(targetId)) meta.unlockedThemes.push(targetId);
                } else if (purchaseType === "bundle_themes") {
                  Object.entries(allCustomThemes).forEach(([k, t]) => {
                    if (t && t.live !== false && !meta.unlockedThemes.includes(k)) meta.unlockedThemes.push(k);
                  });
                }
                await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
                if (meta.ownerEmail) {
                  await sendEmail(env, {
                    to: meta.ownerEmail,
                    subject: `New Storefront Theme Unlocked on ${meta.storeName}!`,
                    html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                      <h2 style="color:#d85a82;margin-top:0;">Your New Theme Is Ready!</h2>
                      <p>Hi ${meta.storeName},</p>
                      <p>Your new storefront theme is unlocked! Open your Store Editor, expand <strong>Theme &amp; Branding</strong>, select your theme, and click <strong>Save &amp; Publish Live</strong>.</p>
                      <p style="margin-top:20px;"><a href="${url.origin}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Open Store Editor</a></p>
                    </div>`
                  });
                }
                return new Response(JSON.stringify({ received: true }), { status: 200, headers: jsonHeaders });
              }
                if (purchaseType === "single_standard" || purchaseType === "single_seasonal") {
                addUnlock(targetId);
              } else if (purchaseType === "bundle_standard") {
                liveCatalog.standard.filter(g => !g.free && !g.comingSoon).forEach(g => addUnlock(g.id));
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
                        <p>Your arcade upgrade is now unlocked! Open your Store Editor and expand <strong>Mini-Games Arcade &amp; Rewards</strong> to attach a discount code or free digital prize, customize its name, and publish it live.</p>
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
            if (status === "active") {
                meta.planStatus = "active";
              } else {
                meta.planStatus = "free";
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
          const slug = obj.metadata?.store_slug || (obj.id ? await env.SHOP_DATA.get(`connect_acct:${obj.id}`) : null);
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

        if (event.type === "checkout.session.completed" && obj.mode === "subscription" && obj.metadata?.member_tier) {
          const slug = obj.metadata.store_slug;
          const tier = Number(obj.metadata.member_tier) || 1;
          const tierName = String(obj.metadata.member_tier_name || `Tier ${tier}`);
          const email = String(obj.customer_details?.email || obj.customer_email || "").trim().toLowerCase();
          const ship = obj.collected_information?.shipping_details || obj.shipping_details || {};
          const name = String(ship.name || obj.customer_details?.name || "VIP Member").trim();
          const addr = ship.address || obj.customer_details?.address || {};
          const shippingAddress = addr.line1
            ? [
                addr.line1,
                addr.line2,
                [addr.city, addr.state, addr.postal_code].filter(Boolean).join(", "),
                addr.country
              ].filter(Boolean).join("\n")
            : "";
          if (slug && email) {
            const memberRec = {
              email,
              name,
              tier,
              tierName,
              shippingAddress,
              status: "active",
              customerId: obj.customer || "",
              subscriptionId: obj.subscription || "",
              joinedAt: new Date().toISOString()
            };
            await env.SHOP_DATA.put(`member:${slug}:${email}`, JSON.stringify(memberRec));
            if (obj.subscription) {
              await env.SHOP_DATA.put(`member_sub:${obj.subscription}`, JSON.stringify({ slug, email }));
            }
            const [meta, rawStore] = await Promise.all([loadStoreMeta(slug), env.SHOP_DATA.get(`store:${slug}:data`)]);
            let storeName = meta?.storeName || slug;
            let ownerEmail = meta?.ownerEmail || "";
            if (rawStore) {
              const sData = JSON.parse(rawStore);
              storeName = sData.shopSettings?.storeName || storeName;
              ownerEmail = sData.shopSettings?.contactEmail || ownerEmail;
              if (!Array.isArray(sData.membersList)) sData.membersList = [];
              sData.membersList = [memberRec, ...sData.membersList.filter(m => m.email !== email)];
              await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(sData));
            }
            if (ownerEmail) {
              await sendEmail(env, {
                to: ownerEmail,
                subject: `New VIP Member on ${storeName}! (${tierName})`,
                html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                  <h2 style="color:#d85a82;margin-top:0;">New VIP Club Member!</h2>
                  <p><strong>${name}</strong> (${email}) just joined <strong>${tierName}</strong> on <strong>${storeName}</strong>!</p>
                  <p style="margin-top:20px;"><a href="${url.origin}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">View Members in Editor</a></p>
                </div>`
              });
            }
          }
        }

        if ((event.type === "customer.subscription.deleted" || event.type === "customer.subscription.updated") && obj.id) {
          const subMapRaw = await env.SHOP_DATA.get(`member_sub:${obj.id}`);
          if (subMapRaw) {
            const { slug, email } = JSON.parse(subMapRaw);
            const active = obj.status === "active" || obj.status === "trialing";
            const mRaw = await env.SHOP_DATA.get(`member:${slug}:${email}`);
            if (mRaw) {
              const mRec = JSON.parse(mRaw);
              mRec.status = active ? "active" : "canceled";
              if (active) await env.SHOP_DATA.put(`member:${slug}:${email}`, JSON.stringify(mRec));
              else await env.SHOP_DATA.delete(`member:${slug}:${email}`);
            }
            const rawStore = await env.SHOP_DATA.get(`store:${slug}:data`);
            if (rawStore) {
              const sData = JSON.parse(rawStore);
              if (Array.isArray(sData.membersList)) {
                sData.membersList = active
                  ? sData.membersList.map(m => m.email === email ? { ...m, status: "active" } : m)
                  : sData.membersList.filter(m => m.email !== email);
                await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(sData));
              }
            }
          }
        }

        return new Response(JSON.stringify({ received: true }), { status: 200, headers: jsonHeaders });
      } catch (err) {
        return new Response(`Connect Webhook Error: ${err.message}`, { status: 400 });
      }
    }
         

                   // =========================================================================
    // AS SEEN ON TIKTOK & YOUTUBE GAMES PAGE (/fun) — CYBER NEON THEME
    // =========================================================================
    if (url.pathname === "/fun" && request.method === "GET") {
      const rawGames = await env.SHOP_DATA.get("platform:fun_games");
      const gamesList = rawGames ? JSON.parse(rawGames) : [];
      const funHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>As Seen on TikTok &amp; YouTube Games | MyLittleShopPage</title>
  <link rel="icon" type="image/png" href="/favicon.png.png?v=2">
  <style>
    :root {
      --bg-color: #0f1020; --card-bg: #181a31; --primary: #ec4899;
      --soft: #312e81; --accent: #22d3ee; --text-dark: #f8fafc;
      --text-muted: #94a3b8; --shadow-tint: rgba(236, 72, 153, 0.22);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Poppins', system-ui, -apple-system, sans-serif; background-color: var(--bg-color);
      background-image:
        radial-gradient(ellipse 80% 380px at 50% 0%, rgba(236, 72, 153, 0.22), transparent 72%),
        radial-gradient(ellipse 60% 300px at 85% 20%, rgba(34, 211, 238, 0.14), transparent 70%);
      color: var(--text-dark); min-height: 100vh; line-height: 1.6;
    }
    .wrap { max-width: 960px; width: 100%; margin: 0 auto; padding: 24px 16px 48px; }
    .top-nav { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 24px; }
    .pill-link {
      display: inline-flex; align-items: center; gap: 6px; background: var(--card-bg); color: var(--accent);
      border: 1.5px solid var(--soft); padding: 7px 15px; border-radius: 999px; font-size: 0.82rem;
      font-weight: 600; text-decoration: none; box-shadow: 0 4px 14px rgba(0,0,0,0.4);
    }
    .pill-link:hover { border-color: var(--accent); }
    .pill-cta { background: linear-gradient(135deg, var(--primary), #9333ea); color: #ffffff; border: none; box-shadow: 0 4px 16px var(--shadow-tint); }
    h1 { font-family: 'Playfair Display', Georgia, serif; font-size: clamp(1.9rem, 4.5vw, 2.7rem); line-height: 1.2; margin-bottom: 8px; }
    h1 span { color: var(--accent); text-shadow: 0 0 18px rgba(34, 211, 238, 0.45); }
    .sub { font-size: 0.94rem; color: var(--text-muted); margin-bottom: 26px; }
    .games-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; }
    @media (max-width: 820px) { .games-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 520px) { .games-grid { grid-template-columns: 1fr; } }
    .game-shell { background: var(--card-bg); border: 2px solid var(--soft); border-radius: 20px; padding: 5px; box-shadow: 0 8px 24px rgba(0,0,0,0.45); transition: transform 0.16s ease, border-color 0.16s ease; }
    .game-shell:hover { transform: translateY(-2px); border-color: var(--primary); box-shadow: 0 10px 28px var(--shadow-tint); }
    .game-card {
      border: 2px dashed var(--soft); border-radius: 15px; padding: 16px; background: var(--bg-color);
      height: 100%; display: flex; flex-direction: column; justify-content: space-between; gap: 14px;
    }
    .day-tag { display: inline-block; background: rgba(34, 211, 238, 0.14); border: 1px solid rgba(34, 211, 238, 0.35); color: var(--accent); font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; padding: 3px 10px; border-radius: 999px; margin-bottom: 8px; }
    .game-emoji { font-size: 2.3rem; line-height: 1; margin-bottom: 6px; }
    .game-title { font-family: 'Playfair Display', Georgia, serif; font-size: 1.25rem; font-weight: 700; color: var(--text-dark); margin-bottom: 4px; }
    .game-desc { font-size: 0.82rem; color: var(--text-muted); line-height: 1.45; }
    .play-btn { width: 100%; padding: 10px 14px; border: none; border-radius: 999px; background: linear-gradient(135deg, var(--primary), #9333ea); color: #ffffff; font-family: inherit; font-size: 0.88rem; font-weight: 700; cursor: pointer; box-shadow: 0 4px 14px var(--shadow-tint); }
    .play-btn:hover { opacity: 0.92; }
    .modal-bg { display: none; position: fixed; inset: 0; background: rgba(6, 7, 18, 0.82); backdrop-filter: blur(5px); z-index: 999; align-items: center; justify-content: center; padding: 12px; }
    .modal-shell { background: var(--card-bg); border: 2px solid var(--primary); border-radius: 26px; padding: 7px; max-width: 390px; width: 100%; box-shadow: 0 0 40px var(--shadow-tint); }
    .modal-stitched { border: 2px dashed var(--soft); border-radius: 20px; padding: 16px 12px; background: var(--card-bg); position: relative; text-align: center; }
    .modal-x { position: absolute; top: 10px; right: 12px; width: 30px; height: 30px; border-radius: 50%; border: 1px solid var(--soft); background: var(--bg-color); color: var(--accent); font-size: 1.15rem; font-weight: 700; cursor: pointer; }
  </style>
</head>
<body>
  <div class="wrap">
    <nav class="top-nav">
      <a href="/" class="pill-link">&larr; Back to MyLittleShopPage</a>
      <a href="/" class="pill-link pill-cta">Open a Free 0% Fee Shop &rarr;</a>
    </nav>
    <h1>As Seen on <span>TikTok &amp; YouTube</span></h1>
    <p class="sub">Every daily mini-game I build and play in my videos—playable free right in your browser.</p>
    <div class="games-grid" id="gamesGrid"></div>
  </div>

    <div class="modal-bg" id="gameModal" style="padding: 8px;" onclick="if(event.target.id==='gameModal') closeGame()">
    <div class="modal-shell" style="max-width: 450px; height: min(690px, calc(100svh - 16px)); display: flex; flex-direction: column;">
      <div class="modal-stitched" style="flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 12px 10px;">
        <button type="button" class="modal-x" onclick="closeGame()">&times;</button>
        <div id="modalDayLabel" style="font-size:0.7rem; font-weight:700; text-transform:uppercase; color:var(--accent); margin-bottom:2px;"></div>
        <h3 id="modalTitle" style="font-family:'Playfair Display', Georgia, serif; color:var(--primary); font-size:1.25rem; margin-bottom:8px;"></h3>
        <div id="funFrameWrap" style="width:100%; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background:var(--bg-color); border:1.5px solid var(--soft); border-radius:16px; padding:4px; overflow:hidden;">
          <iframe id="gameFrame" src="about:blank" scrolling="no" style="width:315px; height:435px; flex-shrink:0; border:none; border-radius:10px; display:block;"></iframe>
        </div>
        <a href="/" style="display:inline-block; margin-top:8px; font-size:0.74rem; font-weight:600; color:var(--accent); text-decoration:none;">
          Built by the creator of MyLittleShopPage.com &rarr;
        </a>
      </div>
    </div>
  </div>
  <script>
    const GAMES = ${JSON.stringify(gamesList)};
    const grid = document.getElementById("gamesGrid");
    function esc(s) { return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }
    function renderGames(list) {
      if (!list.length) {
        grid.innerHTML = '<p style="color:var(--text-muted); font-size:0.9rem;">No games posted yet — check back soon!</p>';
        return;
      }
      grid.innerHTML = list.map((g, idx) => \`
        <div class="game-shell">
          <div class="game-card">
            <div>
              <span class="day-tag">\${esc(g.day)}</span>
              <div class="game-emoji">\${esc(g.emoji || '🎮')}</div>
              <div class="game-title">\${esc(g.title)}</div>
              <p class="game-desc">\${esc(g.desc)}</p>
            </div>
            <button type="button" class="play-btn" onclick="openGameIdx(\${idx})">Play Now &rarr;</button>
          </div>
        </div>
      \`).join("");
    }
    let currentFiltered = GAMES;
    function filterGames() {
      const q = document.getElementById("gameSearch").value.toLowerCase().trim();
      currentFiltered = GAMES.filter(g =>
        (g.day||"").toLowerCase().includes(q) || (g.title||"").toLowerCase().includes(q) || (g.desc||"").toLowerCase().includes(q)
      );
      renderGames(currentFiltered);
    }
    function fitFunGameFrame() {
      const wrap = document.getElementById("funFrameWrap");
      const frame = document.getElementById("gameFrame");
      if (!wrap || !frame || document.getElementById("gameModal").style.display === "none") return;
      const scale = Math.min((wrap.clientWidth - 8) / 315, (wrap.clientHeight - 8) / 435, 1.4);
      frame.style.transform = 'scale(' + scale + ')';
      frame.style.transformOrigin = "center center";
    }
    window.addEventListener("resize", fitFunGameFrame);

    function openGameIdx(idx) {
      const g = currentFiltered[idx];
      if (!g) return;
      document.getElementById("modalDayLabel").textContent = g.day || "";
      document.getElementById("modalTitle").textContent = g.title || "";
      const frame = document.getElementById("gameFrame");
      frame.src = g.file.startsWith("/") ? g.file : "/" + g.file;
      document.getElementById("gameModal").style.display = "flex";
      requestAnimationFrame(() => {
        fitFunGameFrame();
        try { frame.focus(); } catch (e) {}
      });
    }
    function closeGame() {
      document.getElementById("gameModal").style.display = "none";
      document.getElementById("gameFrame").src = "about:blank";
    }
    renderGames(GAMES);
  <\/script>
</body>
</html>`;
      return new Response(funHtml, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
    }

    if (url.pathname === "/api/platform/save-fun-games" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const games = Array.isArray(body.games) ? body.games : [];
      await env.SHOP_DATA.put("platform:fun_games", JSON.stringify(games));
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

           // =========================================================================
    // PLATFORM ADMIN DASHBOARD (/platform-admin)
    // =========================================================================


    if (url.pathname === "/platform-admin" && request.method === "GET") {
      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Command Center | MyLittleShopPage</title>
      <style>
        *{box-sizing:border-box}
        body{font-family:system-ui,-apple-system,sans-serif;background:#0b1120;color:#e2e8f0;max-width:880px;margin:20px auto;padding:0 14px 44px}
        .card{background:#111827;border:1.5px solid #1f2937;border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 8px 24px rgba(0,0,0,0.35)}
        input,textarea,select{padding:9px 11px;border:1.5px solid #334155;border-radius:9px;font-size:14px;width:100%;margin-top:4px;font-family:inherit;background:#0f172a;color:#f8fafc}
        input:focus,textarea:focus,select:focus{outline:none;border-color:#38bdf8}
        button{background:#2563eb;color:#fff;border:none;padding:8px 15px;border-radius:8px;font-weight:700;cursor:pointer;font-size:13px;transition:background .15s}
        button:hover{background:#1d4ed8}
        button.sec{background:#1e293b;color:#38bdf8;border:1.5px solid #334155}
        button.sec:hover{border-color:#38bdf8}
        button.danger{background:#1e293b;color:#f87171;border:1.5px solid #7f1d1d}
        button.danger:hover{background:#7f1d1d;color:#fff}
        button.pill{background:#0f172a;color:#94a3b8;border:1.5px solid #334155;padding:5px 12px;font-size:12px;border-radius:99px}
        button.pill.active{background:#2563eb;color:#fff;border-color:#38bdf8}
        .badge{display:inline-block;padding:2px 9px;border-radius:6px;font-size:11px;font-weight:700;letter-spacing:.02em}
        .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}
        .stat-box{background:#111827;border:1.5px solid #1f2937;border-radius:12px;padding:12px 8px;text-align:center}
        .stat-num{font-size:22px;font-weight:800;color:#38bdf8;line-height:1.2}
        .stat-lbl{font-size:11px;color:#94a3b8;font-weight:600;margin-top:2px;text-transform:uppercase;letter-spacing:.04em}
        .grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
        details.drawer{background:#111827;border:1.5px solid #1f2937;border-radius:14px;margin-bottom:14px;overflow:hidden}
        details.drawer summary{padding:14px 16px;font-weight:700;color:#f8fafc;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center;background:#162033}
        details.drawer summary::-webkit-details-marker{display:none}
        .drawer-body{padding:14px 16px;border-top:1px solid #1f2937}
        .switch{position:relative;display:inline-block;width:42px;height:24px;flex-shrink:0}
        .switch input{opacity:0;width:0;height:0}
        .slider{position:absolute;cursor:pointer;inset:0;background:#334155;transition:.2s;border-radius:34px}
        .slider:before{position:absolute;content:"";height:18px;width:18px;left:3px;bottom:3px;background:#fff;transition:.2s;border-radius:50%}
        .switch input:checked + .slider{background:#10b981}
        .switch input:checked + .slider:before{transform:translateX(18px)}
        @media(max-width:640px){.grid2{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}}
      </style></head><body>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <div>
          <div style="font-size:11px;font-weight:800;letter-spacing:.1em;color:#38bdf8;text-transform:uppercase;">MyLittleShopPage</div>
          <h1 style="color:#f8fafc;margin:0;font-size:1.5rem;">Command Center</h1>
        </div>
        <button id="refreshTopBtn" class="sec" style="display:none;" onclick="loadDash()">Refresh</button>
      </div>

      <div id="loginBox" class="card">
        <label style="font-size:13px;color:#94a3b8;"><strong>MASTER ADMIN PASSWORD</strong></label>
        <input type="password" id="pwd" placeholder="Enter ADMIN_PASSWORD..." onkeydown="if(event.key==='Enter')loadDash()">
        <button style="margin-top:10px;width:100%;padding:11px;" onclick="loadDash()">Unlock Console</button>
        <p id="err" style="color:#f87171;font-size:13px;margin:8px 0 0;font-weight:600;"></p>
      </div>

      <div id="dashArea" style="display:none;">
        <div class="stats">
          <div class="stat-box"><div class="stat-num" id="stPaid" style="color:#10b981;">0</div><div class="stat-lbl">Pro ($20/mo)</div></div>
          <div class="stat-box"><div class="stat-num" id="stTrial" style="color:#38bdf8;">0</div><div class="stat-lbl">Free Shops</div></div>
          <div class="stat-box"><div class="stat-num" id="stCustom">0</div><div class="stat-lbl">Pending Games</div></div>
          <div class="stat-box"><div class="stat-num" id="stTotal" style="color:#f8fafc;">0</div><div class="stat-lbl">Total Shops</div></div>
        </div>

        <details class="drawer" id="customOrdersDrawer" open>
          <summary>
            <span>Custom Game Orders (<span id="customCountLabel">0</span>)</span>
            <span style="font-size:12px;color:#94a3b8;font-weight:500;">Tap to toggle</span>
          </summary>
          <div class="drawer-body" id="ordersArea"></div>
        </details>

        <details class="drawer" id="gamesCatalogDrawer">
          <summary>
            <span>Manage Arcade Games (<span id="liveGamesCountLabel">2</span> Live)</span>
            <span style="font-size:12px;color:#94a3b8;font-weight:500;">Tap to manage</span>
          </summary>
          <div class="drawer-body">
            <p style="font-size:13px;color:#94a3b8;margin-top:0;"><strong>Scratch</strong> &amp; <strong>Cash Catch</strong> stay ON for all shops. Toggle paid games ON as you upload their <code>.html</code> files.</p>
              <div style="display:flex;justify-content:space-between;align-items:center;background:#0f172a;border:1px solid #334155;border-radius:10px;padding:10px 12px;margin-bottom:12px;">
              <div>
                <strong style="font-size:14px;color:#f8fafc;">Bypass Ko-fi Bio Check (Testing Mode)</strong>
                <div style="font-size:12px;color:#94a3b8;">Turn ON while testing Ko-fi imports without owning the Ko-fi page</div>
              </div>
             <label class="switch"><input type="checkbox" id="skipKofiVerifyChk" onchange="localStorage.setItem('skip_kofi',this.checked?'1':'0');fetch('/api/platform/toggle-kofi-verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:savedPwd,skip:this.checked})})"><span class="slider"></span></label>
            </div>
                        <div style="display:flex;justify-content:space-between;align-items:center;background:#0f172a;border:1px solid #334155;border-radius:10px;padding:10px 12px;margin-bottom:12px;">
              <div>
                <strong style="font-size:14px;color:#f8fafc;">Custom Branded Game Orders ($35 / $45)</strong>
                <div style="font-size:12px;color:#94a3b8;">Allow shop owners to order custom reskinned games</div>
              </div>
              <label class="switch"><input type="checkbox" id="customOrdersLiveChk"><span class="slider"></span></label>
            </div>
            
            <div id="gamesManagerList"></div>
            <button style="width:100%;margin-top:10px;padding:11px;" onclick="saveGameOverrides()">Save Game Settings</button>
            <p id="gamesSaveMsg" style="font-size:13px;font-weight:700;text-align:center;margin:8px 0 0;"></p>
          </div>
        </details>

        <details class="drawer" id="funGamesDrawer">
          <summary>
            <span>TikTok &amp; YouTube Games (/fun) (<span id="funGamesCountLabel">0</span>)</span>
            <span style="font-size:12px;color:#94a3b8;font-weight:500;">Tap to add daily games</span>
          </summary>
          <div class="drawer-body">
            <div style="background:#0f172a;border:1.5px solid #38bdf8;border-radius:10px;padding:12px;margin-bottom:12px;">
              <strong style="font-size:13px;color:#f8fafc;display:block;margin-bottom:8px;">+ Add New Daily Game (Appears at Top of /fun)</strong>
              <div class="grid2" style="margin-bottom:8px;">
                <input id="fgDay" placeholder="Day # (e.g. Day 1)">
                <input id="fgEmoji" placeholder="Emoji (e.g. 🐕💩)">
              </div>
              <div class="grid2" style="margin-bottom:8px;">
                <input id="fgTitle" placeholder="Game Title (e.g. Dog Poo Dash)">
                <input id="fgFile" placeholder="File Path (e.g. /fun/dogpoo.html)">
              </div>
              <input id="fgDesc" placeholder="Short 1-line funny description..." style="margin-bottom:8px;">
              <button type="button" style="width:100%;" onclick="addFunGame()">+ Add &amp; Publish to /fun</button>
              <p id="fgSaveMsg" style="font-size:12px;color:#34d399;text-align:center;margin:6px 0 0;font-weight:600;"></p>
            </div>
            <div id="funGamesList"></div>
          </div>
        </details>

                <details class="drawer" id="themesManagerDrawer">
          <summary>
            <span>Manage Storefront Themes (<span id="customThemesCountLabel">0</span> Added)</span>
            <span style="font-size:12px;color:#94a3b8;font-weight:500;">Tap to create / toggle / bundle</span>
          </summary>
          <div class="drawer-body">
            <p style="font-size:13px;color:#94a3b8;margin-top:0;">Your 8 original themes stay free for all shops. Create new paid themes below using a <strong>1-Click Idea Starter</strong> or the <strong>Auto-Match</strong> generator, then toggle them <strong>On / Off</strong> anytime.</p>

            <!-- Option A Bundle Deal Box -->
            <div style="background:#0f172a;border:1.5px solid #334155;border-radius:10px;padding:12px;margin-bottom:14px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;">
                <div>
                  <strong style="font-size:13px;color:#38bdf8;">All-Access Theme Bundle Deal (Option A)</strong>
                  <div style="font-size:11px;color:#94a3b8;">Unlocks all active paid themes at once when 2+ paid themes are live</div>
                </div>
                <label class="switch"><input type="checkbox" id="themeBundleEnabledChk" onchange="saveThemeBundleSettings()"><span class="slider"></span></label>
              </div>
              <div class="grid2">
                <div>
                  <label style="font-size:11px;color:#cbd5e1;">Bundle Title</label>
                  <input id="themeBundleLabel" value="All-Access Theme Bundle" placeholder="e.g. 5-Theme Creator Pack" onchange="saveThemeBundleSettings()">
                </div>
                <div>
                  <label style="font-size:11px;color:#cbd5e1;">Bundle Price ($ USD)</label>
                  <input type="number" id="themeBundlePrice" value="15" min="1" step="1" onchange="saveThemeBundleSettings()">
                </div>
              </div>
              <p id="bundleSaveMsg" style="font-size:11px;color:#34d399;margin:6px 0 0;font-weight:600;"></p>
            </div>

            <!-- Active Custom Themes List -->
            <div id="platformThemesList" style="margin-bottom:14px;"></div>

            <!-- Theme Creator + 24 Idea Starters + Auto-Match + Live Preview -->
            <div style="background:#0f172a;border:1.5px solid #38bdf8;border-radius:10px;padding:12px;">
              <strong style="font-size:13px;color:#f8fafc;display:block;margin-bottom:6px;">+ Create New Theme</strong>

              <div style="margin-bottom:10px;">
                <div style="font-size:11px;color:#94a3b8;font-weight:700;text-transform:uppercase;letter-spacing:.04em;margin-bottom:5px;">1-Click Idea Starters (24 Curated Palettes):</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px;" id="starterCatTabs">
                  <button type="button" class="pill active" onclick="renderIdeaStarters('pastel',this)">Pastel &amp; Cute (6)</button>
                  <button type="button" class="pill" onclick="renderIdeaStarters('neutral',this)">Aesthetic &amp; Neutral (6)</button>
                  <button type="button" class="pill" onclick="renderIdeaStarters('luxe',this)">Bold &amp; Luxe (6)</button>
                  <button type="button" class="pill" onclick="renderIdeaStarters('seasonal',this)">Seasonal Drops (6)</button>
                </div>
                <div id="ideaStartersGrid" style="display:flex;flex-wrap:wrap;gap:6px;"></div>
              </div>

              <div style="display:flex;align-items:center;gap:8px;background:#111827;border:1px solid #1f2937;border-radius:8px;padding:8px;margin-bottom:10px;flex-wrap:wrap;">
                <span style="font-size:12px;color:#cbd5e1;">Or pick 1 main color:</span>
                <input type="color" id="autoMatchSeed" value="#8b5cf6" style="width:42px;height:30px;padding:1px;margin:0;cursor:pointer;">
                <button type="button" class="sec" style="padding:5px 11px;font-size:12px;" onclick="autoMatchThemeColors(false)">Auto-Match Light</button>
                <button type="button" class="sec" style="padding:5px 11px;font-size:12px;" onclick="autoMatchThemeColors(true)">Auto-Match Dark</button>
              </div>

              <div class="grid2" style="margin-bottom:8px;">
                <div>
                  <label style="font-size:11px;color:#cbd5e1;">Theme Name</label>
                  <input id="newThemeName" placeholder="e.g. Lavender Luxe" oninput="updateThemePreviewCard()">
                </div>
                <div>
                  <label style="font-size:11px;color:#cbd5e1;">Unlock Price ($ USD, 0 = Free)</label>
                  <input type="number" id="newThemePrice" value="5" min="0" step="1">
                </div>
              </div>

              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px;">
                <label style="font-size:11px;color:#cbd5e1;">Page BG <input type="color" id="ntBg" value="#f8f5fc" oninput="updateThemePreviewCard()" style="height:32px;padding:2px;cursor:pointer;"></label>
                <label style="font-size:11px;color:#cbd5e1;">Card / Modal <input type="color" id="ntCard" value="#ffffff" oninput="updateThemePreviewCard()" style="height:32px;padding:2px;cursor:pointer;"></label>
                <label style="font-size:11px;color:#cbd5e1;">Buttons <input type="color" id="ntPrimary" value="#8b5cf6" oninput="updateThemePreviewCard()" style="height:32px;padding:2px;cursor:pointer;"></label>
                <label style="font-size:11px;color:#cbd5e1;">Borders <input type="color" id="ntSoft" value="#e9d5ff" oninput="updateThemePreviewCard()" style="height:32px;padding:2px;cursor:pointer;"></label>
                <label style="font-size:11px;color:#cbd5e1;">Accent <input type="color" id="ntAccent" value="#7e22ce" oninput="updateThemePreviewCard()" style="height:32px;padding:2px;cursor:pointer;"></label>
                <label style="font-size:11px;color:#cbd5e1;">Main Text <input type="color" id="ntText" value="#2e1065" oninput="updateThemePreviewCard()" style="height:32px;padding:2px;cursor:pointer;"></label>
              </div>

              <!-- Live Mini-Preview Card -->
              <div id="themeLivePreviewBox" style="border-radius:12px;padding:12px;margin-bottom:10px;border:1.5px solid #e9d5ff;background:#f8f5fc;color:#2e1065;">
                <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;opacity:.8;" id="prevThemeHeader">Live Theme Preview</div>
                <div id="prevThemeCard" style="background:#ffffff;border:1.5px solid #e9d5ff;border-radius:10px;padding:10px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div>
                    <div id="prevThemeTitle" style="font-weight:700;font-size:13px;">Sample Boutique Item</div>
                    <div id="prevThemeAccent" style="font-size:11px;font-weight:600;color:#7e22ce;">Only 3 left in stock!</div>
                  </div>
                  <span id="prevThemeBtn" style="background:#8b5cf6;color:#fff;padding:6px 12px;border-radius:99px;font-size:11px;font-weight:700;">Add to Basket</span>
                </div>
              </div>

              <button type="button" style="width:100%;padding:10px;" onclick="addPlatformTheme()">+ Add Theme (Starts Toggled On)</button>
              <p id="themeSaveMsg" style="font-size:12px;font-weight:700;text-align:center;margin:8px 0 0;"></p>
            </div>
          </div>
        </details>

        <div class="grid2">
          <div class="card" id="noticeCard">
            <h3 style="margin-top:0;color:#38bdf8;font-size:1.05rem;">Bren the Developer Notice</h3>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
              <button type="button" class="pill" onclick="fillPreset('welcome')">Welcome</button>
              <button type="button" class="pill" onclick="fillPreset('feature')">New Feature</button>
              <button type="button" class="pill" onclick="fillPreset('update')">Update</button>
            </div>
            <input id="noticeSlug" placeholder="Blank = ALL stores, or store slug">
            <textarea id="noticeMsg" rows="3" placeholder="Message shown in shop editor (blank to clear)" style="margin-top:8px;"></textarea>
            <div style="display:flex;gap:8px;margin-top:10px;">
              <button onclick="setNotice()">Publish Notice</button>
              <button class="sec" onclick="document.getElementById('noticeMsg').value='';setNotice()">Clear</button>
            </div>
            <p id="noticeStatus" style="font-size:12px;margin:8px 0 0;font-weight:600;"></p>
            <div id="activeStoreNotices" style="margin-top:8px;font-size:12px;color:#94a3b8;"></div>
          </div>

          <div class="card">
            <h3 style="margin-top:0;color:#38bdf8;font-size:1.05rem;">Manual Password Set</h3>
            <p style="font-size:12px;color:#94a3b8;margin:0 0 8px;">Or tap <strong>Reset Email</strong> on any store card below.</p>
            <input id="resetSlug" placeholder="Store slug (e.g. pinkbudgetco)">
            <input id="resetNewPwd" placeholder="Temp password (6+ chars)" style="margin-top:8px;">
            <button style="margin-top:10px;" onclick="resetPwd()">Set Temp Password</button>
            <p id="resetMsg" style="font-size:12px;margin:8px 0 0;font-weight:600;"></p>
          </div>
        </div>

                <div class="card">
          <h3 style="margin:0 0 10px;color:#38bdf8;font-size:1.05rem;">Homepage Showcase &amp; Stores Directory (<span id="storeCount">0</span>)</h3>
          <div style="background:#0f172a;border:1px solid #334155;border-radius:10px;padding:10px 12px;margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px;">
              <div>
                <strong style="font-size:13px;color:#f8fafc;">Pro-Only Homepage Directory</strong>
                <div style="font-size:11px;color:#94a3b8;">OFF = All shops with 1+ real product show on homepage &bull; ON = Only Pro ($20/mo) shops show</div>
              </div>
              <label class="switch"><input type="checkbox" id="dirProOnlyChk" onchange="saveDirectoryCfg()"><span class="slider"></span></label>
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <input id="dirFlagshipSlug" placeholder="Girlfriend's store slug (flips 'Where It All Started' live)" style="margin:0;padding:7px 10px;font-size:12px;">
              <button type="button" class="sec" style="white-space:nowrap;" onclick="saveDirectoryCfg()">Save</button>
            </div>
            <div id="dirCfgMsg" style="font-size:11px;color:#34d399;margin-top:5px;font-weight:600;"></div>
          </div>
          <input id="storeSearch" placeholder="Search by shop name, slug, or email..." oninput="renderStores()" style="margin-bottom:10px;">
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;" id="storeFilters">
            <button type="button" class="pill active" onclick="setFilter('all',this)">All</button>
            <button type="button" class="pill" onclick="setFilter('paid',this)">Pro ($20/mo / VIP)</button>
            <button type="button" class="pill" onclick="setFilter('trial',this)">Free Tier</button>
            <button type="button" class="pill" onclick="setFilter('nostripe',this)">No Stripe</button>
          </div>
          <div id="storesList"></div>
        </div>
      </div>

      <script>
                let savedPwd = "";
        let funGamesData = [];
        function renderFunGamesManager() {
          document.getElementById("funGamesCountLabel").textContent = funGamesData.length;
          document.getElementById("funGamesList").innerHTML = !funGamesData.length
            ? "<p style='font-size:13px;color:#94a3b8;margin:0;text-align:center;'>No TikTok/YouTube games added yet.</p>"
            : funGamesData.map((g, i) => \`
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0f172a;border:1px solid #1f2937;border-radius:9px;padding:8px 12px;margin-bottom:6px;">
                <div>
                  <strong style="color:#38bdf8;font-size:12px;">\${esc(g.day)}</strong> &bull;
                  <strong style="color:#f8fafc;font-size:13px;">\${esc(g.emoji)} \${esc(g.title)}</strong>
                  <div style="font-size:11px;color:#94a3b8;">\${esc(g.file)} &mdash; \${esc(g.desc)}</div>
                </div>
                <button type="button" class="danger" style="padding:4px 10px;font-size:11px;" onclick="deleteFunGame(\${i})">Delete</button>
              </div>
            \`).join("");
        }
        async function addFunGame() {
          const title = document.getElementById("fgTitle").value.trim();
          const file = document.getElementById("fgFile").value.trim();
          if (!title || !file) return alert("Enter a title and file path (e.g. /fun/dogpoo.html)");
          funGamesData.unshift({
            day: document.getElementById("fgDay").value.trim() || ("Day " + (funGamesData.length + 1)),
            emoji: document.getElementById("fgEmoji").value.trim() || "🎮",
            title,
            file: file.startsWith("/") ? file : "/" + file,
            desc: document.getElementById("fgDesc").value.trim()
          });
          const r = await fetch("/api/platform/save-fun-games", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, games: funGamesData })
          });
          if (r.ok) {
            ["fgDay","fgEmoji","fgTitle","fgFile","fgDesc"].forEach(id => document.getElementById(id).value = "");
            renderFunGamesManager();
            const m = document.getElementById("fgSaveMsg");
            m.textContent = "Published live to /fun!";
            setTimeout(() => m.textContent = "", 2500);
          }
        }
        async function deleteFunGame(idx) {
          if (!confirm("Remove this game from /fun?")) return;
          funGamesData.splice(idx, 1);
          await fetch("/api/platform/save-fun-games", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, games: funGamesData })
          });
          renderFunGamesManager();
        }
                        let allStores = [], currentFilter = "all", catalogData = null, overridesData = {}, themesData = {}, themeBundleData = { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };

        const IDEA_STARTERS = {
          pastel: [
            { label: "Lavender Luxe",      bg: "#f8f5fc", card: "#ffffff", primary: "#8b5cf6", soft: "#e9d5ff", accent: "#7e22ce", text: "#2e1065" },
            { label: "Peach Bellini",      bg: "#fff7f2", card: "#ffffff", primary: "#f97316", soft: "#fed7aa", accent: "#c2410c", text: "#431407" },
            { label: "Baby Blue Cloud",    bg: "#f0f7ff", card: "#ffffff", primary: "#3b82f6", soft: "#dbeafe", accent: "#1d4ed8", text: "#172554" },
            { label: "Mint Macaron",       bg: "#f0fdf9", card: "#ffffff", primary: "#10b981", soft: "#d1fae5", accent: "#047857", text: "#064e3b" },
            { label: "Buttercream Yellow", bg: "#fefce8", card: "#ffffff", primary: "#eab308", soft: "#fef08a", accent: "#a16207", text: "#422006" },
            { label: "Cotton Candy",       bg: "#fdf4ff", card: "#ffffff", primary: "#d946ef", soft: "#f5d0fe", accent: "#a21caf", text: "#4a044e" }
          ],
          neutral: [
            { label: "Mocha Latte",        bg: "#f7f3ef", card: "#ffffff", primary: "#6f4e37", soft: "#e6dcd3", accent: "#a47148", text: "#2c1e16" },
            { label: "Sage & Cream",       bg: "#f4f7f4", card: "#ffffff", primary: "#52796f", soft: "#cad2c5", accent: "#354f52", text: "#1b2a26" },
            { label: "Warm Terracotta",    bg: "#fbf5f2", card: "#ffffff", primary: "#c85a32", soft: "#edd5c8", accent: "#9a3412", text: "#3b170b" },
            { label: "Champagne Silk",     bg: "#faf7f2", card: "#ffffff", primary: "#b08d57", soft: "#ebe2d5", accent: "#856537", text: "#2e2414" },
            { label: "Matcha Oat",         bg: "#f5f8f2", card: "#ffffff", primary: "#658354", soft: "#dce5d5", accent: "#425936", text: "#1e2b18" },
            { label: "Charcoal & Clay",    bg: "#f4f4f5", card: "#ffffff", primary: "#27272a", soft: "#e4e4e7", accent: "#a1626b", text: "#18181b" }
          ],
          luxe: [
            { label: "Midnight Rose",      bg: "#18121e", card: "#241b2d", primary: "#f43f5e", soft: "#3f2e4d", accent: "#fda4af", text: "#fff1f2" },
            { label: "Emerald & Gold",     bg: "#0d1f18", card: "#152e24", primary: "#eab308", soft: "#244739", accent: "#fde047", text: "#ecfdf5" },
            { label: "Cherry Cola",        bg: "#fdf2f4", card: "#ffffff", primary: "#9f1239", soft: "#fecdd3", accent: "#881337", text: "#4c0519" },
            { label: "Royal Plum",         bg: "#faf5ff", card: "#ffffff", primary: "#6b21a8", soft: "#e9d5ff", accent: "#86198f", text: "#3b0764" },
            { label: "Ocean Breeze",       bg: "#f0f9ff", card: "#ffffff", primary: "#0284c7", soft: "#bae6fd", accent: "#0369a1", text: "#0c4a6e" },
            { label: "Cyber Neon",         bg: "#0f1020", card: "#181a31", primary: "#ec4899", soft: "#312e81", accent: "#22d3ee", text: "#f8fafc" }
          ],
          seasonal: [
            { label: "Easter Pastel",      bg: "#fdf8ff", card: "#ffffff", primary: "#c084fc", soft: "#e9d5ff", accent: "#14b8a6", text: "#3b0764" },
            { label: "Summer Sunset",      bg: "#fff8f1", card: "#ffffff", primary: "#f43f5e", soft: "#fed7aa", accent: "#ea580c", text: "#431407" },
            { label: "Autumn Pumpkin",     bg: "#fdf6ee", card: "#ffffff", primary: "#d97706", soft: "#fde68a", accent: "#92400e", text: "#451a03" },
            { label: "Cozy Cranberry",     bg: "#fdf4f5", card: "#ffffff", primary: "#be123c", soft: "#fecdd3", accent: "#15803d", text: "#4c0519" },
            { label: "St. Patrick's Clover",bg: "#f2fbf5", card: "#ffffff", primary: "#16a34a", soft: "#bbf7d0", accent: "#ca8a04", text: "#052e16" },
            { label: "Winter Frost",       bg: "#f2f8fc", card: "#ffffff", primary: "#0ea5e9", soft: "#bae6fd", accent: "#0369a1", text: "#082f49" }
          ]
        };

        function renderIdeaStarters(cat, btn){
          if(btn){
            document.querySelectorAll("#starterCatTabs .pill").forEach(b=>b.classList.remove("active"));
            btn.classList.add("active");
          }
          const list = IDEA_STARTERS[cat] || IDEA_STARTERS.pastel;
          document.getElementById("ideaStartersGrid").innerHTML = list.map((s, idx) => \`
            <button type="button" class="pill" style="display:inline-flex;align-items:center;gap:6px;color:#f8fafc;" onclick="applyIdeaStarter('\${cat}', \${idx})">
              <span style="width:10px;height:10px;border-radius:50%;background:\${s.primary};border:1px solid #fff;"></span>\${esc(s.label)}
            </button>
          \`).join("");
        }

        function applyIdeaStarter(cat, idx){
          const s = (IDEA_STARTERS[cat] || [])[idx];
          if(!s) return;
          document.getElementById("newThemeName").value = s.label;
          document.getElementById("ntBg").value = s.bg;
          document.getElementById("ntCard").value = s.card;
          document.getElementById("ntPrimary").value = s.primary;
          document.getElementById("ntSoft").value = s.soft;
          document.getElementById("ntAccent").value = s.accent;
                    document.getElementById("ntText").value = s.text;
          updateThemePreviewCard();
        }

        function autoMatchThemeColors(isDark){
          const hex = document.getElementById("autoMatchSeed").value || "#8b5cf6";
          const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
          const mix = (c, target, amt) => Math.round(c + (target - c) * amt).toString(16).padStart(2, "0");
          const blend = (target, amt) => "#" + mix(r, target, amt) + mix(g, target, amt) + mix(b, target, amt);
          if(isDark){
            document.getElementById("ntBg").value = blend(14, 0.88);
            document.getElementById("ntCard").value = blend(24, 0.82);
            document.getElementById("ntPrimary").value = hex;
            document.getElementById("ntSoft").value = blend(45, 0.68);
            document.getElementById("ntAccent").value = blend(255, 0.45);
            document.getElementById("ntText").value = "#f8fafc";
          } else {
            document.getElementById("ntBg").value = blend(255, 0.93);
            document.getElementById("ntCard").value = "#ffffff";
            document.getElementById("ntPrimary").value = hex;
            document.getElementById("ntSoft").value = blend(255, 0.78);
            document.getElementById("ntAccent").value = blend(0, 0.25);
            document.getElementById("ntText").value = blend(0, 0.75);
          }
          updateThemePreviewCard();
        }

        function updateThemePreviewCard(){
          const bg = document.getElementById("ntBg").value;
          const card = document.getElementById("ntCard").value;
          const primary = document.getElementById("ntPrimary").value;
          const soft = document.getElementById("ntSoft").value;
          const accent = document.getElementById("ntAccent").value;
          const text = document.getElementById("ntText").value;
          const name = document.getElementById("newThemeName").value.trim() || "Live Theme Preview";
          const box = document.getElementById("themeLivePreviewBox");
          const cEl = document.getElementById("prevThemeCard");
          box.style.background = bg; box.style.borderColor = soft; box.style.color = text;
          cEl.style.background = card; cEl.style.borderColor = soft;
          document.getElementById("prevThemeHeader").textContent = name;
          document.getElementById("prevThemeAccent").style.color = accent;
          document.getElementById("prevThemeBtn").style.background = primary;
        }

          function renderThemesManager(){
          const entries = Object.entries(themesData || {});
          document.getElementById("customThemesCountLabel").textContent = entries.length;
          document.getElementById("platformThemesList").innerHTML = !entries.length
            ? "<p style='font-size:13px;color:#94a3b8;margin:0;text-align:center;'>No paid themes created yet (8 free starter themes active). Use an Idea Starter below to add your first one!</p>"
            : entries.map(([key, t]) => {
              const isLive = t.live !== false;
              const priceDollars = Math.round(Number(t.priceCents || 500) / 100);
              return \`
              <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:#0f172a;border:1px solid #1f2937;border-radius:9px;padding:8px 12px;margin-bottom:6px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                  <label class="switch"><input type="checkbox" \${isLive ? 'checked' : ''} onchange="togglePlatformTheme('\${esc(key)}', this.checked)"><span class="slider"></span></label>
                  <div style="display:flex;gap:3px;">
                    \${[t.bg, t.card, t.primary, t.soft, t.accent, t.text].map(c => \`<span style="width:13px;height:13px;border-radius:4px;background:\${esc(c)};border:1px solid #475569;display:inline-block;"></span>\`).join("")}
                  </div>
                  <strong style="font-size:13px;color:\${isLive ? '#f8fafc' : '#64748b'};">\${esc(t.label)}</strong>
                  <span class="badge" style="background:#064e3b;color:#34d399;">\${priceDollars > 0 ? '$' + priceDollars : 'FREE'}</span>
                </div>
                <button type="button" class="danger" style="padding:4px 10px;font-size:11px;" onclick="deletePlatformTheme('\${esc(key)}')">Delete</button>
              </div>
            \`;
            }).join("");
        }

        async function persistThemesState(){
          return fetch("/api/platform/save-themes", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, themes: themesData, themeBundle: themeBundleData })
          });
        }

        async function saveThemeBundleSettings(){
          themeBundleData = {
            enabled: document.getElementById("themeBundleEnabledChk").checked,
            label: document.getElementById("themeBundleLabel").value.trim() || "All-Access Theme Bundle",
            priceCents: Math.max(100, Math.round((parseFloat(document.getElementById("themeBundlePrice").value) || 15) * 100))
          };
          const r = await persistThemesState();
          const msg = document.getElementById("bundleSaveMsg");
          if(r.ok && msg){ msg.textContent = "Bundle settings saved!"; setTimeout(() => { msg.textContent = ""; }, 2000); }
        }

        async function togglePlatformTheme(key, isOn){
          if(!themesData[key]) return;
          themesData[key].live = Boolean(isOn);
          renderThemesManager();
          await persistThemesState();
        }

        async function addPlatformTheme(){
          const msg = document.getElementById("themeSaveMsg");
          const label = document.getElementById("newThemeName").value.trim();
          if(!label){ msg.style.color="#f87171"; msg.textContent="Enter a theme name first."; return; }
          const key = "pt_" + label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") + "_" + Date.now().toString(36).slice(-3);
          const textCol = document.getElementById("ntText").value;
          const priceDollars = Math.max(0, parseFloat(document.getElementById("newThemePrice").value) || 0);
          themesData[key] = {
            label,
            live: true,
            priceCents: Math.round(priceDollars * 100),
            bg: document.getElementById("ntBg").value,
            card: document.getElementById("ntCard").value,
            primary: document.getElementById("ntPrimary").value,
            soft: document.getElementById("ntSoft").value,
            accent: document.getElementById("ntAccent").value,
            text: textCol,
            muted: textCol
          };
          const r = await persistThemesState();
          if(r.ok){
            document.getElementById("newThemeName").value = "";
            renderThemesManager();
            msg.style.color="#34d399"; msg.textContent="Theme added & toggled ON! Live in all shop editors.";
          } else { msg.style.color="#f87171"; msg.textContent="Error saving theme."; }
        }

        async function deletePlatformTheme(key){
          if(!confirm("Delete this theme?")) return;
          delete themesData[key];
          const r = await persistThemesState();
          if(r.ok) renderThemesManager();
        }
        function esc(s){return String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
        function fillPreset(t){
          const b = document.getElementById("noticeMsg");
          if(t==="welcome") b.value = "Hey there, welcome! I'm so excited to have your shop here. Set up your theme and Stripe payouts below, and send me any feedback via the homepage anytime!";
          if(t==="feature") b.value = "New feature just dropped! Check out the Mini-Games Arcade & Rewards drawer below to unlock new games for your shoppers.";
          if(t==="update") b.value = "Quick heads-up: I just pushed a fresh update to make your shop editor faster on mobile. Send feedback anytime!";
        }
        function setFilter(f, btn){
          currentFilter = f;
          document.querySelectorAll("#storeFilters .pill").forEach(b=>b.classList.remove("active"));
          if(btn) btn.classList.add("active");
          renderStores();
        }
        function renderStores(){
          const q = (document.getElementById("storeSearch")?.value || "").toLowerCase().trim();
          const filtered = allStores.filter(s => {
            if(q && !(s.storeName||"").toLowerCase().includes(q) && !(s.slug||"").toLowerCase().includes(q) && !(s.ownerEmail||"").toLowerCase().includes(q)) return false;
            if(currentFilter === "paid") return s.planStatus === "active";
            if(currentFilter === "trial") return s.planStatus !== "active";
            if(currentFilter === "expiring") return false;
            if(currentFilter === "nostripe") return !s.stripeChargesEnabled;
            return true;
          });
          document.getElementById("storeCount").textContent = filtered.length;
          document.getElementById("storesList").innerHTML = !filtered.length
            ? "<p style='font-size:13px;color:#94a3b8;text-align:center;'>No matching stores.</p>"
              : filtered.map(s => {
              const isPaid = s.planStatus === "active";
              const hasPromo = !isPaid && s.trialDaysLeft > 0;
              const pLbl = isPaid ? "PRO ($20/MO / VIP)" : (hasPromo ? \`PRO TRIAL (\${s.trialDaysLeft}D LEFT)\` : "FREE TIER");
              const pBg = isPaid ? "#064e3b" : (hasPromo ? "#78350f" : "#1e3a8a");
              const pCol = isPaid ? "#34d399" : (hasPromo ? "#fbbf24" : "#93c5fd");
              return \`<div style="border:1px solid #1f2937;border-radius:10px;padding:12px;margin-bottom:8px;background:#0f172a;">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;">
                  <div>
                    <div style="font-size:14px;color:#f8fafc;"><strong>\${esc(s.storeName)}</strong> (<a href="/\${esc(s.slug)}" target="_blank" style="color:#38bdf8;">/\${esc(s.slug)}</a>)</div>
                    <div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap;">
                      <span class="badge" style="background:\${pBg};color:\${pCol};">\${pLbl}</span>
                      <span class="badge" style="background:\${s.stripeChargesEnabled?'#1e3a8a':'#7f1d1d'};color:\${s.stripeChargesEnabled?'#93c5fd':'#fca5a5'};">\${s.stripeChargesEnabled?'Stripe Ready':'No Stripe'}</span>
                      <span class="badge" style="background:#1e293b;color:#cbd5e1;">\${s.productCount} items &bull; \${s.orderCount} orders</span>
                    </div>
                    <div style="font-size:12px;color:#94a3b8;margin-top:5px;">\${esc(s.ownerEmail)} &bull; \${esc(s.country||'US')}</div>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                      <select onchange="if(this.value){updPlan('\${esc(s.slug)}',this.value);this.value='';}" style="width:auto;margin:0;padding:4px 8px;font-size:11px;font-weight:700;">
                      <option value="">Change Plan...</option>
                      <option value="promo_1m">Grant 1 Month Pro Trial</option>
                      <option value="promo_2m">Grant 2 Months Pro Trial</option>
                      <option value="promo_3m">Grant 3 Months Pro Trial</option>
                      <option value="unlimited">Grant Unlimited VIP (Free)</option>
                      <option value="free">Set to Free Tier</option>
                    </select>
                    <button class="sec" style="padding:5px 9px;font-size:11px;color:\${s.hideFromDirectory?'#f87171':'#34d399'};" onclick="toggleDirHide('\${esc(s.slug)}',\${!s.hideFromDirectory})">\${s.hideFromDirectory?'Hidden on Home':'On Homepage'}</button>
                    <button class="sec" style="padding:5px 9px;font-size:11px;" onclick="giftCustomGame('\${esc(s.slug)}')">+ Gift Game</button>
                    <button class="sec" style="padding:5px 9px;font-size:11px;" onclick="msgStore('\${esc(s.slug)}')">Message</button>
                    <button class="sec" style="padding:5px 9px;font-size:11px;" onclick="sendResetEmail('\${esc(s.slug)}',this)">Reset Email</button>
                    <button class="danger" style="padding:5px 9px;font-size:11px;" onclick="delStore('\${esc(s.slug)}')">Delete</button>
                  </div>
                </div>
              </div>\`;
            }).join("");
        }
                function syncSeasonalPreviewLabels(){
          const baseMap = {};
          document.querySelectorAll("[data-game-label]").forEach(inp => {
            const suffix = inp.dataset.gameLabel.replace(/^game-/, "");
            baseMap[suffix] = inp.value.trim() || inp.placeholder;
          });
          document.querySelectorAll("[data-seasonal-lbl]").forEach(el => {
            const hol = el.dataset.holiday;
            const suffix = el.dataset.suffix;
            if(baseMap[suffix]) el.textContent = hol + " " + baseMap[suffix];
          });
        }
          function renderGamesManager(){
          if(!catalogData) return;
          document.getElementById("customOrdersLiveChk").checked = Boolean(overridesData._customGamesLive);
          let liveCount = 0;
          const makeStdRow = (g, i) => {
            const ov = overridesData[g.id] || overridesData[g.legacyId] || {};
            const isLive = g.free ? true : Boolean(ov.live);
            const curLabel = (ov.label && ov.label.trim()) ? ov.label.trim() : g.label;
            if(isLive) liveCount++;
            return \`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#0f172a;border:1px solid #1f2937;border-radius:9px;padding:7px 10px;margin-bottom:6px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:190px;">
                <span class="badge" style="background:#1e293b;color:#38bdf8;">SLOT \${i + 1}</span>
                \${g.free ? \`<span class="badge" style="background:#064e3b;color:#34d399;">FREE</span>\` : \`<label class="switch"><input type="checkbox" data-game-live="\${g.id}" \${isLive?'checked':''}><span class="slider"></span></label>\`}
                <input data-game-label="\${g.id}" value="\${esc(curLabel)}" placeholder="\${esc(g.label)}" style="margin:0;padding:5px 8px;font-size:13px;font-weight:700;">
              </div>
              <input data-game-file="\${g.id}" value="\${esc(ov.file || g.file)}" placeholder="/game.html" style="width:185px;max-width:100%;margin:0;padding:5px 8px;font-size:12px;">
            </div>\`;
          };
          document.getElementById("gamesManagerList").innerHTML =
            "<h4 style='margin:6px 0;color:#38bdf8;'>5 Rotating Arcade Slots (Swap anytime for Holidays or Surprise Drops!)</h4>" +
            catalogData.standard.map((g, i) => makeStdRow(g, i)).join("");
          document.getElementById("liveGamesCountLabel").textContent = liveCount;
        }
          async function saveGameOverrides(){
          const msg = document.getElementById("gamesSaveMsg");
          msg.style.color = "#94a3b8"; msg.textContent = "Saving...";
          const next = {
            _customGamesLive: document.getElementById("customOrdersLiveChk").checked
          };
          document.querySelectorAll("[data-game-file]").forEach(inp => {
            const id = inp.dataset.gameFile;
            const chk = document.querySelector(\`[data-game-live="\${id}"]\`);
            const lblInp = document.querySelector(\`[data-game-label="\${id}"]\`);
            next[id] = {
              file: inp.value.trim(),
              live: chk ? chk.checked : true,
              ...(lblInp ? { label: lblInp.value.trim() } : {})
            };
          });
          const res = await fetch("/api/platform/save-games", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, overrides: next })
          });
         if(res.ok){ overridesData = next; renderGamesManager(); msg.style.color = "#34d399"; msg.textContent = "Saved! Game names, toggles & file paths are live."; }
          else { msg.style.color = "#f87171"; msg.textContent = "Error saving games."; }
        }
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
          document.getElementById("refreshTopBtn").style.display = "inline-block";
          if (document.getElementById("skipKofiVerifyChk")) document.getElementById("skipKofiVerifyChk").checked = localStorage.getItem("skip_kofi") === "1";
          if (data.globalNotice) document.getElementById("noticeMsg").value = data.globalNotice;
          const directList = data.directNotices || [];
          document.getElementById("activeStoreNotices").innerHTML = directList.length
            ? "Active store notices: " + directList.map(n => \`<strong>/\${esc(n.slug)}</strong> <a href="#" onclick="clearDirectNotice('\${esc(n.slug)}');return false;" style="color:#f87171;">(clear)</a>\`).join(", ") : "";
          allStores = data.stores || [];
          catalogData = data.catalog || null;
          overridesData = data.gameOverrides || {};
          themesData = data.platformThemes || {};
          themeBundleData = data.themeBundle || { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };
          funGamesData = data.funGames || [];
          renderFunGamesManager();
          const dCfg = data.directoryConfig || { proOnly: false, flagshipSlug: "" };
          if (document.getElementById("dirProOnlyChk")) document.getElementById("dirProOnlyChk").checked = Boolean(dCfg.proOnly);
          if (document.getElementById("dirFlagshipSlug")) document.getElementById("dirFlagshipSlug").value = dCfg.flagshipSlug || "";
          renderIdeaStarters("pastel");
          renderThemesManager();
          renderGamesManager();
          renderStores();
          const orders = (data.orders || []).slice().sort((a,b) => (a.status === "pending" ? -1 : 1));
          const pendingCount = orders.filter(o => o.status !== "delivered").length;
          document.getElementById("stPaid").textContent = allStores.filter(s => s.planStatus === "active").length;
          document.getElementById("stTrial").textContent = allStores.filter(s => s.planStatus !== "active").length;
          document.getElementById("stCustom").textContent = pendingCount;
          document.getElementById("stTotal").textContent = allStores.length;
          document.getElementById("customCountLabel").textContent = pendingCount + " pending / " + orders.length + " total";
          document.getElementById("customOrdersDrawer").open = pendingCount > 0;
          document.getElementById("ordersArea").innerHTML = !orders.length ? "<p style='font-size:13px;color:#94a3b8;margin:0;'>No custom game orders yet!</p>" : orders.map(o => {
            const done = o.status === "delivered";
            const fileVal = o.file || "/cashcatch.html";
            return \`<div style="border:1.5px solid \${done?'#1f2937':'#38bdf8'};border-radius:10px;padding:12px;margin-bottom:10px;background:#0f172a;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap;">
                <strong style="color:#f8fafc;">\${esc(o.storeName)} (/\${esc(o.slug)})</strong>
                <span class="badge" style="background:\${done?'#064e3b':'#78350f'};color:\${done?'#34d399':'#fbbf24'};">\${done?'ORDER COMPLETED':'PENDING'}</span>
              </div>
              <div style="font-size:13px;margin-bottom:8px;color:#94a3b8;">
                <strong style="color:#e2e8f0;">\${esc(o.baseGame)}</strong> \${o.holiday ? '(' + esc(o.holiday) + ')' : ''} &bull;
                <a href="\${esc(o.websiteUrl)}" target="_blank" style="color:#38bdf8;">Visit Shop</a> &bull;
                <a href="\${esc(fileVal)}" target="_blank" style="color:#34d399;">Test Game</a> &bull; \${esc(o.ownerEmail)}
              </div>
              <div class="grid2" style="margin-bottom:8px;">
                <input id="lbl-\${o.id}" value="\${esc(o.label || 'Custom ' + o.baseGame)}" placeholder="Game Title">
                <input id="file-\${o.id}" value="\${esc(fileVal)}" placeholder="/custom-game.html">
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button onclick="deliver('\${esc(o.slug)}','\${o.id}')">\${done?'Update Game':'Complete Order & Deliver'}</button>
                <button class="danger" onclick="delCustom('\${esc(o.slug)}','\${o.id}')">Delete Order</button>
              </div>
            </div>\`;
          }).join("");
        }
                async function giftCustomGame(slug){
          const label = prompt("Custom Game Title for /" + slug + ":", "Custom Branded Game");
          if(!label) return;
          const file = prompt("Game HTML file path (e.g. /her-game.html or /cashcatch.html):", "/cashcatch.html");
          if(!file) return;
          const r = await fetch("/api/platform/gift-custom", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body: JSON.stringify({ password: savedPwd, slug, label: label.trim(), file: file.trim() })
          });
          if(r.ok){ alert("Custom game gifted & delivered to /" + slug + "!"); loadDash(); }
          else { alert("Error gifting custom game."); }
        }
        function msgStore(slug){ document.getElementById("noticeSlug").value = slug; document.getElementById("noticeCard").scrollIntoView({behavior:"smooth"}); document.getElementById("noticeMsg").focus(); }
        async function clearDirectNotice(slug){ await fetch("/api/platform/set-notice",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug,message:""})}); loadDash(); }
        async function sendResetEmail(slug, btn){ const o=btn.textContent; btn.disabled=true; btn.textContent="Sending..."; const r=await fetch(\`/\${slug}/api/admin/forgot-password\`,{method:"POST"}); btn.textContent=r.ok?"Sent!":"Wait 5m"; setTimeout(()=>{btn.disabled=false;btn.textContent=o;},2500); }
        async function resetPwd(){ const m=document.getElementById("resetMsg"), r=await fetch("/api/platform/reset-store-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug:document.getElementById("resetSlug").value,newPassword:document.getElementById("resetNewPwd").value})}), d=await r.json(); m.style.color=r.ok?"#34d399":"#f87171"; m.textContent=r.ok?"Updated! Email: "+(d.ownerEmail||""):(d.error||"Error"); }
        async function setNotice(){ const s=document.getElementById("noticeStatus"), r=await fetch("/api/platform/set-notice",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug:document.getElementById("noticeSlug").value,message:document.getElementById("noticeMsg").value})}); s.style.color=r.ok?"#34d399":"#f87171"; s.textContent=r.ok?"Published!":"Error"; if(r.ok)loadDash(); }
        async function updPlan(slug, action){ const r=await fetch("/api/platform/update-plan",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug,action})}); if(r.ok)loadDash(); }
        async function deliver(slug, orderId){ const r=await fetch("/api/platform/deliver-custom",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug,orderId,label:document.getElementById("lbl-"+orderId).value,file:document.getElementById("file-"+orderId).value})}); if(r.ok){alert("Order completed & owner notified!");loadDash();} }
        async function delCustom(slug, orderId){ if(!confirm("Delete this custom game order?"))return; const r=await fetch("/api/platform/delete-custom",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug,orderId})}); if(r.ok)loadDash(); }
        async function saveDirectoryCfg(){ const r=await fetch("/api/platform/directory-config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,proOnly:document.getElementById("dirProOnlyChk").checked,flagshipSlug:document.getElementById("dirFlagshipSlug").value})}); if(r.ok){const m=document.getElementById("dirCfgMsg");m.textContent="Saved!";setTimeout(()=>m.textContent="",2000);} }
        async function toggleDirHide(slug,hide){ const r=await fetch("/api/platform/toggle-dir-hide",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug,hide})}); if(r.ok)loadDash(); }
        async function delStore(slug){ if(!confirm("Permanently delete /"+slug+" and all its photos/data?"))return; const r=await fetch("/api/platform/delete-store",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:savedPwd,slug})}); if(r.ok)loadDash(); }

      <\/script></body></html>`;
      return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
      if (url.pathname === "/api/platform/custom-orders" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const failKey = `platform_fails:${ip}`;
      const fails = Number(await env.SHOP_DATA.get(failKey) || 0);
      if (fails >= 5) {
        return new Response(JSON.stringify({ error: "Too many failed tries. Locked for 30 mins." }), { status: 429, headers: jsonHeaders });
      }
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        await env.SHOP_DATA.put(failKey, String(fails + 1), { expirationTtl: 1800 });
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      if (fails > 0) await env.SHOP_DATA.delete(failKey);
        const [queueRaw, globalNoticeRaw, overridesRaw, themesRaw, bundleRaw, dirCfgRaw, funGamesRaw, noticeKeysList, keyList] = await Promise.all([
        env.SHOP_DATA.get("platform:custom_orders"),
        env.SHOP_DATA.get("platform:notice:global"),
        env.SHOP_DATA.get("platform:game_overrides"),
        env.SHOP_DATA.get("platform:custom_themes"),
        env.SHOP_DATA.get("platform:theme_bundle"),
        env.SHOP_DATA.get("platform:directory_config"),
        env.SHOP_DATA.get("platform:fun_games"),
        env.SHOP_DATA.list({ prefix: "platform:notice:" }),
        env.SHOP_DATA.list({ prefix: "store:" })
      ]);
      const funGames = funGamesRaw ? JSON.parse(funGamesRaw) : [];
      const orders = queueRaw ? JSON.parse(queueRaw) : [];
      const globalNoticeObj = globalNoticeRaw ? JSON.parse(globalNoticeRaw) : null;
      const gameOverrides = overridesRaw ? JSON.parse(overridesRaw) : {};
      const platformThemes = themesRaw ? JSON.parse(themesRaw) : {};
      const themeBundle = bundleRaw ? JSON.parse(bundleRaw) : { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };
      const directoryConfig = dirCfgRaw ? JSON.parse(dirCfgRaw) : { proOnly: false, flagshipSlug: "" };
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
          hideFromDirectory: Boolean(m.hideFromDirectory),
          stripeChargesEnabled: Boolean(m.stripeChargesEnabled), createdAt: m.createdAt
        };
      }))).filter(Boolean).sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

              return new Response(JSON.stringify({
        orders, stores, catalog: await getEffectiveGameCatalog(env), gameOverrides, platformThemes, themeBundle, directoryConfig, funGames, directNotices,
        globalNotice: globalNoticeObj ? globalNoticeObj.text : ""
      }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/directory-config" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      await env.SHOP_DATA.put("platform:directory_config", JSON.stringify({
        proOnly: Boolean(body.proOnly),
        flagshipSlug: sanitizeSlug(body.flagshipSlug)
      }));
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/toggle-dir-hide" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const targetSlug = sanitizeSlug(body.slug);
      const meta = await loadStoreMeta(targetSlug);
      if (!meta) return new Response(JSON.stringify({ error: "Store not found" }), { status: 404, headers: jsonHeaders });
      meta.hideFromDirectory = Boolean(body.hide);
      await env.SHOP_DATA.put(`store:${targetSlug}:meta`, JSON.stringify(meta));
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/save-themes" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const themes = body.themes && typeof body.themes === "object" ? body.themes : {};
      const bundle = body.themeBundle && typeof body.themeBundle === "object" ? body.themeBundle : { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };
      await Promise.all([
        env.SHOP_DATA.put("platform:custom_themes", JSON.stringify(themes)),
        env.SHOP_DATA.put("platform:theme_bundle", JSON.stringify(bundle))
      ]);
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

       if (url.pathname === "/api/platform/toggle-kofi-verify" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      await env.SHOP_DATA.put("platform:skip_kofi_verify", body.skip ? "true" : "false");
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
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

    if (url.pathname === "/api/platform/update-plan" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const targetSlug = sanitizeSlug(body.slug);
      const meta = await loadStoreMeta(targetSlug);
      if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
      const act = String(body.action || "");
      if (act === "unlimited") {
        meta.planStatus = "active";
        meta.isVipFree = true;
        meta.stripeSubscriptionId = "";
        meta.trialEndsAt = "";
      } else if (act === "promo_1m" || act === "promo_2m" || act === "promo_3m") {
        const months = act === "promo_1m" ? 1 : (act === "promo_2m" ? 2 : 3);
        const end = new Date();
        end.setMonth(end.getMonth() + months);
        meta.planStatus = "free";
        meta.isVipFree = false;
        meta.stripeSubscriptionId = "";
        meta.trialEndsAt = end.toISOString();
      } else {
        meta.planStatus = "free";
        meta.isVipFree = false;
        meta.stripeSubscriptionId = "";
        meta.trialEndsAt = "";
      }
      await env.SHOP_DATA.put(`store:${targetSlug}:meta`, JSON.stringify(meta));
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

        if (url.pathname === "/api/platform/gift-custom" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const slug = sanitizeSlug(body.slug);
      const label = String(body.label || "Custom Branded Game").trim();
      const rawFile = String(body.file || "/cashcatch.html").trim();
      const file = rawFile.startsWith("/") ? rawFile : "/" + rawFile;
      const meta = await loadStoreMeta(slug);
      if (!meta) return new Response(JSON.stringify({ error: "Store not found" }), { status: 404, headers: jsonHeaders });

      if (!Array.isArray(meta.customOrders)) meta.customOrders = [];
      const giftedOrder = {
        id: "cust_" + Date.now(),
        slug,
        storeName: meta.storeName || slug,
        ownerEmail: meta.ownerEmail || "",
        type: "custom_standard",
        baseGame: label,
        holiday: "",
        websiteUrl: `${url.origin}/${slug}`,
        status: "delivered",
        file,
        label,
        createdAt: new Date().toISOString()
      };
      meta.customOrders.push(giftedOrder);
      await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));

      const queueRaw = await env.SHOP_DATA.get("platform:custom_orders");
      const queue = queueRaw ? JSON.parse(queueRaw) : [];
      queue.unshift(giftedOrder);
      await env.SHOP_DATA.put("platform:custom_orders", JSON.stringify(queue.slice(0, 200)));

      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/deliver-custom" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const slug = sanitizeSlug(body.slug);
      const orderId = String(body.orderId || "");
      const file = String(body.file || "").trim();
      const label = String(body.label || "Custom Branded Game").trim();
      const meta = await loadStoreMeta(slug);
      if (!meta) return new Response(JSON.stringify({ error: "Store not found" }), { status: 404, headers: jsonHeaders });
      const order = (meta.customOrders || []).find(o => o.id === orderId);
      if (!order) return new Response(JSON.stringify({ error: "Order not found" }), { status: 404, headers: jsonHeaders });
      const wasPending = order.status !== "delivered";
      order.status = "delivered";
      order.file = file.startsWith("/") ? file : "/" + file;
      order.label = label;
      await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
      const queueRaw = await env.SHOP_DATA.get("platform:custom_orders");
      if (queueRaw) {
        const queue = JSON.parse(queueRaw);
        const qItem = queue.find(x => x.id === orderId);
        if (qItem) { qItem.status = "delivered"; qItem.file = order.file; qItem.label = label; await env.SHOP_DATA.put("platform:custom_orders", JSON.stringify(queue)); }
      }
      if (wasPending && meta.ownerEmail) {
        await sendEmail(env, {
          to: meta.ownerEmail,
          subject: `Your Custom Mini-Game "${label}" Is Ready!`,
          html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;"><h2 style="color:#d85a82;margin-top:0;">Your Custom Game Is Live!</h2><p>Hi ${meta.storeName},</p><p>Your custom branded mini-game (<strong>${label}</strong>) is ready! Open your Store Editor and expand <strong>Mini-Games Arcade &amp; Rewards</strong> to set up your prize and publish it live.</p><p style="margin-top:20px;"><a href="${url.origin}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Open Store Editor</a></p></div>`
        });
      }
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/delete-custom" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const slug = sanitizeSlug(body.slug);
      const orderId = String(body.orderId || "");
      const meta = await loadStoreMeta(slug);
      if (meta && Array.isArray(meta.customOrders)) {
        meta.customOrders = meta.customOrders.filter(o => o.id !== orderId);
        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
      }
      const queueRaw = await env.SHOP_DATA.get("platform:custom_orders");
      if (queueRaw) {
        await env.SHOP_DATA.put("platform:custom_orders", JSON.stringify(JSON.parse(queueRaw).filter(x => x.id !== orderId)));
      }
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

    if (url.pathname === "/api/platform/delete-store" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (!env.ADMIN_PASSWORD || !timingSafeEqual(String(body.password || ""), env.ADMIN_PASSWORD)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
      }
      const targetSlug = sanitizeSlug(body.slug);
      if (!targetSlug) return new Response(JSON.stringify({ error: "Invalid slug" }), { status: 400, headers: jsonHeaders });
      const meta = await loadStoreMeta(targetSlug);
      for (const prefix of [`img/${targetSlug}/`, `digital/${targetSlug}/`]) {
        let cursor;
        do {
          const listed = await env.MEDIA_BUCKET.list({ prefix, cursor });
          if (listed.objects.length > 0) await env.MEDIA_BUCKET.delete(listed.objects.map(o => o.key));
          cursor = listed.truncated ? listed.cursor : undefined;
        } while (cursor);
      }
      await env.SHOP_DATA.delete(`store:${targetSlug}:meta`);
      await env.SHOP_DATA.delete(`store:${targetSlug}:data`);
      await env.SHOP_DATA.delete(`platform:notice:${targetSlug}`);
      if (meta && meta.stripeCustomerId) await env.SHOP_DATA.delete(`billing_cust:${meta.stripeCustomerId}`);
      return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
    }

            // =========================================================================
    // STRIPE STANDARD OAUTH CALLBACK (GET /api/stripe/oauth-callback)
    // =========================================================================
    if (url.pathname === "/api/stripe/oauth-callback" && request.method === "GET") {
      const code = url.searchParams.get("code");
      const stateSlug = sanitizeSlug(url.searchParams.get("state"));
      if (!code || !stateSlug) {
        return Response.redirect(`${url.origin}/${stateSlug || ""}?stripe_error=1#admin`, 302);
      }
      const meta = await loadStoreMeta(stateSlug);
      if (!meta) return Response.redirect(`${url.origin}/`, 302);

      const tokenParams = new URLSearchParams();
      tokenParams.append("grant_type", "authorization_code");
      tokenParams.append("code", code);

        const tokenRes = await fetch("https://connect.stripe.com/oauth/token", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: tokenParams.toString(),
      });
      const tokenData = await tokenRes.json();
      if (tokenRes.ok && tokenData.stripe_user_id) {
        meta.stripeAccountId = tokenData.stripe_user_id;
        meta.stripeChargesEnabled = true;
        await env.SHOP_DATA.put(`store:${stateSlug}:meta`, JSON.stringify(meta));
        await env.SHOP_DATA.put(`connect_acct:${tokenData.stripe_user_id}`, stateSlug);
        return Response.redirect(`${url.origin}/${stateSlug}?stripe_connected=true#admin`, 302);
      }
      return Response.redirect(`${url.origin}/${stateSlug}?stripe_error=1#admin`, 302);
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
        const [raw, themesRaw, bundleRaw] = await Promise.all([
          env.SHOP_DATA.get(`store:${slug}:data`),
          env.SHOP_DATA.get("platform:custom_themes"),
          env.SHOP_DATA.get("platform:theme_bundle")
        ]);
        const parsed = raw ? JSON.parse(raw) : {};
        const platformThemes = themesRaw ? JSON.parse(themesRaw) : {};
        const themeBundle = bundleRaw ? JSON.parse(bundleRaw) : { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };
        const shopSettings = normalizeShopSettings(parsed.shopSettings, meta.storeName);

                                const isPro = isStorePro(meta);
        const unlockedSet = new Set(getStoreUnlockedSlotIds(meta, isPro));
        const effectiveUnlockedThemes = isPro
          ? [...new Set([...ALL_CORE_THEME_IDS, ...(meta.unlockedThemes || []), ...Object.keys(platformThemes)])]
          : [...new Set([...FREE_THEME_IDS, ...(meta.unlockedThemes || [])])];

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

        const rawProductsList = Array.isArray(parsed.products) ? parsed.products : [];
        let publicProductsList = rawProductsList;
        if (!isPro) {
          let digitalIncluded = 0;
          publicProductsList = rawProductsList
            .filter(p => {
              if (p.productType !== "digital") return true;
              if (digitalIncluded < 1) {
                digitalIncluded++;
                return true;
              }
              return false;
            })
            .slice(0, 5);
        }

        const effectiveCatalog = await getEffectiveGameCatalog(env);
        const publicCatalog = {
          ...effectiveCatalog,
          standard: effectiveCatalog.standard.filter(g => unlockedSet.has(g.id))
        };

        const activeRewardsMap = {};
        const allRewardEligibleGames = [
          ...deliveredCustoms,
          ...(isPro ? publicCatalog.standard.map(g => ({ id: g.id })) : [])
        ].filter(g => gameToggles[g.id] !== false);

        for (const g of allRewardEligibleGames) {
          const rw = shopSettings.customGameRewards && shopSettings.customGameRewards[g.id];
          if (!rw) continue;
          const rType = rw.rewardType === "digital_product" ? "digital_product" : "discount";
          if (rType === "digital_product" && rw.freeProductId) {
            const giftProd = rawProductsList.find(p => String(p.id) === String(rw.freeProductId) && p.productType === "digital");
            if (giftProd) {
              activeRewardsMap[g.id] = {
                rewardType: "digital_product",
                freeProductId: String(giftProd.id),
                freeProductName: giftProd.name,
                discountText: "FREE " + giftProd.name,
                winMessage: rw.winMessage || "Congrats! You unlocked a free digital gift:",
                unlockLevel: Number(rw.unlockLevel) || 1
              };
            }
          } else if (rw.code && String(rw.code).trim()) {
            activeRewardsMap[g.id] = {
              rewardType: "discount",
              discountText: rw.discountText || "15% OFF",
              winMessage: rw.winMessage || "Congrats! Use this code at checkout:",
              unlockLevel: Number(rw.unlockLevel) || 1
            };
          }
        }
          if (!isPro && !effectiveUnlockedThemes.includes(shopSettings.siteTheme || "pink")) {
          shopSettings.siteTheme = "pink";
        }
       const FREE_BORDERS = new Set(["none", "classic", "shimmer"]);
        if (!isPro) {
          if (!FREE_BORDERS.has(shopSettings.bannerBorderStyle || "classic")) {
            shopSettings.bannerBorderStyle = "classic";
          }
          delete shopSettings.bannerBorderColor;
          delete shopSettings.bannerBorderSpeed;
        }
                let activeMember = null;
        const vipCookie = getCookie(request, `vip_session_${slug}`);
        if (vipCookie && env.SESSION_SECRET) {
          const verified = await verifyMemberToken(slug, vipCookie, env.SESSION_SECRET);
          if (verified) {
            const mRaw = await env.SHOP_DATA.get(`member:${slug}:${verified.email}`);
            if (mRaw) {
              const mRec = JSON.parse(mRaw);
              if (mRec.status === "active") {
                activeMember = { email: mRec.email, name: mRec.name, tier: mRec.tier, tierName: mRec.tierName || `Tier ${mRec.tier}` };
              }
            }
          }
        }

                const activeMembersList = Array.isArray(parsed.membersList)
          ? parsed.membersList.filter(m => m && m.status === "active")
          : [];
        const safeMembershipConfig = isPro && shopSettings.membership?.enabled
          ? {
              enabled: true,
              title: shopSettings.membership.title || "VIP Club",
              subtitle: shopSettings.membership.subtitle || "Join for exclusive digital drops & VIP perks!",
              tiers: (shopSettings.membership.tiers || [])
                .filter(t => t && t.enabled !== false)
                .map(t => {
                  const maxSpots = Math.max(0, Number(t.maxSpots || 0));
                  const taken = activeMembersList.filter(m => Number(m.tier) === Number(t.level)).length;
                  return {
                    ...t,
                    maxSpots,
                    ...(maxSpots > 0 ? { spotsRemaining: Math.max(0, maxSpots - taken) } : {})
                  };
                })
            }
          : { enabled: false, tiers: [] };

        return new Response(
          JSON.stringify({
            activeMember,
            membershipConfig: safeMembershipConfig,
            storeMeta: {
              slug: meta.slug,
              storeName: meta.storeName,
              planActive: true,
              isPro,
              stripeReady: Boolean(meta.stripeAccountId),
            },
            platformThemes,
            themeBundle,
            unlockedThemes: effectiveUnlockedThemes,
            gameCatalog: publicCatalog,
            unlockedGames: [...unlockedSet],
            deliveredCustoms,
            customGameRewards: activeRewardsMap,
            customGameReward: null,
            products: publicProductsList,
            approvedReviews: parsed.approvedReviews || [],
            categories: parsed.categories || [],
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
                        meta.ownerEmail = newEmail;
        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));

        const rawData = await env.SHOP_DATA.get(`store:${slug}:data`);
        if (rawData) {
          const storeData = JSON.parse(rawData);
          if (!storeData.shopSettings) storeData.shopSettings = {};
          storeData.shopSettings.contactEmail = newEmail;
          await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(storeData));
        }

        if (meta.stripeCustomerId && env.STRIPE_SECRET_KEY) {
          try {
            const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
            await fetch(`https://${stripeHost}/v1/customers/${encodeURIComponent(meta.stripeCustomerId)}`, {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: `email=${encodeURIComponent(newEmail)}`,
            });
          } catch (e) {}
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
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const loginFailKey = `login_fails:${slug}:${ip}`;
        const fails = Number(await env.SHOP_DATA.get(loginFailKey) || 0);
        if (fails >= 5) {
          return new Response(JSON.stringify({ error: "Too many failed attempts. Wait 15 minutes." }), { status: 429, headers: jsonHeaders });
        }
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }
        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          if (body.password) await env.SHOP_DATA.put(loginFailKey, String(fails + 1), { expirationTtl: 900 });
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }
        if (fails > 0) await env.SHOP_DATA.delete(loginFailKey);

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

        const [directNoticeRaw, globalNoticeRaw, effectiveCatalog, themesRaw, bundleRaw] = await Promise.all([
          env.SHOP_DATA.get(`platform:notice:${slug}`),
          env.SHOP_DATA.get("platform:notice:global"),
          getEffectiveGameCatalog(env),
          env.SHOP_DATA.get("platform:custom_themes"),
          env.SHOP_DATA.get("platform:theme_bundle")
        ]);
                const platformThemes = themesRaw ? JSON.parse(themesRaw) : {};
        const themeBundle = bundleRaw ? JSON.parse(bundleRaw) : { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };
        const platformNotice = directNoticeRaw
          ? JSON.parse(directNoticeRaw)
          : (globalNoticeRaw ? JSON.parse(globalNoticeRaw) : null);
                const isPro = isStorePro(meta);
        const allUnlockedThemes = isPro
          ? [...new Set([...ALL_CORE_THEME_IDS, ...(meta.unlockedThemes || []), ...Object.keys(platformThemes)])]
          : [...new Set([...FREE_THEME_IDS, ...(meta.unlockedThemes || [])])];
        const allUnlockedGames = getStoreUnlockedSlotIds(meta, isPro);

        return new Response(
          JSON.stringify({
            ...data,
            ownerEmail: meta.ownerEmail || "",
            platformNotice,
            platformThemes,
            themeBundle,
            unlockedThemes: allUnlockedThemes,
            gameCatalog: effectiveCatalog,
            unlockedGames: allUnlockedGames,
            customOrders: meta.customOrders || [],
            billing: {
              planStatus: meta.planStatus,
              isPro,
              isVipFree: Boolean(meta.isVipFree || (meta.planStatus === "active" && !meta.stripeSubscriptionId)),
              trialDaysLeft,
              planActive: true,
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
                const isPro = isStorePro(meta);
        const existingRaw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const existingData = existingRaw ? JSON.parse(existingRaw) : {};

        const maxPhotosPerProduct = isPro ? 6 : 3;
        const incomingProducts = (Array.isArray(body.products) ? body.products : (existingData.products || [])).map(p => {
          const trimmedImages = Array.isArray(p.images) ? p.images.filter(Boolean).slice(0, maxPhotosPerProduct) : (p.image ? [p.image] : []);
          const trimmedClean = Array.isArray(p.cleanImages) ? p.cleanImages.filter(Boolean).slice(0, maxPhotosPerProduct) : undefined;
          return {
            ...p,
            images: trimmedImages,
            image: trimmedImages[0] || p.image || "",
            ...(trimmedClean ? { cleanImages: trimmedClean } : {})
          };
        });
          if (isPro && incomingProducts.length > 100) {
          return new Response(
            JSON.stringify({ error: "Pro shops can list up to 100 products to keep your storefront fast." }),
            { status: 400, headers: jsonHeaders }
          );
        }
        if (!isPro) {
          if (incomingProducts.length > 5) {
            return new Response(
              JSON.stringify({ error: "Free shops can publish up to 5 products. Upgrade to Pro ($20/mo) for up to 100 products!" }),
              { status: 402, headers: jsonHeaders }
            );
          }
          const digitalCount = incomingProducts.filter(p => p.productType === "digital").length;
          if (digitalCount > 1) {
            return new Response(
              JSON.stringify({ error: "Free shops can include up to 1 digital download. Upgrade to Pro ($20/mo) for unlimited digital products!" }),
              { status: 402, headers: jsonHeaders }
            );
          }
        }

        const normalizedSettings = normalizeShopSettings(
          body.shopSettings || existingData.shopSettings,
          meta.storeName
        );
        const chosenTheme = normalizedSettings.siteTheme || "pink";
        if (!isPro && !FREE_THEME_IDS.has(chosenTheme) && !(meta.unlockedThemes || []).includes(chosenTheme)) {
          const themesRaw = await env.SHOP_DATA.get("platform:custom_themes");
          const allThemes = themesRaw ? JSON.parse(themesRaw) : {};
          const tObj = allThemes[chosenTheme];
          if (!tObj || Number(tObj.priceCents || 0) > 0) {
            normalizedSettings.siteTheme = "pink";
          }
        }
        const FREE_BORDERS = new Set(["none", "classic", "shimmer"]);
        if (!isPro) {
          if (!FREE_BORDERS.has(normalizedSettings.bannerBorderStyle || "classic")) {
            normalizedSettings.bannerBorderStyle = "classic";
          }
          delete normalizedSettings.bannerBorderColor;
          delete normalizedSettings.bannerBorderSpeed;
        }
        if (normalizedSettings.storeName !== meta.storeName) {
          meta.storeName = normalizedSettings.storeName;
          await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        }
          const newData = {
          products: incomingProducts,
          approvedReviews: Array.isArray(body.approvedReviews) ? body.approvedReviews : (existingData.approvedReviews || []),
          pendingReviews: Array.isArray(body.pendingReviews) ? body.pendingReviews : (existingData.pendingReviews || []),
          categories: Array.isArray(body.categories) ? body.categories : (existingData.categories || []),
          recentOrders: Array.isArray(body.recentOrders) ? body.recentOrders : (existingData.recentOrders || []),
          membersList: Array.isArray(existingData.membersList) ? existingData.membersList : [],
          shopSettings: normalizedSettings,
        };

        const cleanData = await extractImagesToKV(env, slug, newData);

        // Auto-delete any old R2 images or digital files no longer used by this shop
          const collectUsedKeys = (obj, set = new Set()) => {
          if (typeof obj === "string" && obj.startsWith(`/${slug}/img/`)) {
            set.add(`img/${slug}/${obj.slice(`/${slug}/img/`.length)}`);
            return set;
          }
          if (!obj || typeof obj !== "object") return set;
          if (Array.isArray(obj)) {
            obj.forEach((v) => collectUsedKeys(v, set));
            return set;
          }
          for (const [k, v] of Object.entries(obj)) {
            if (k === "digitalFileId" && typeof v === "string" && v) {
              set.add(`digital/${slug}/${v}`);
            } else if (typeof v === "string" && v.startsWith(`/${slug}/img/`)) {
              set.add(`img/${slug}/${v.slice(`/${slug}/img/`.length)}`);
            } else {
              collectUsedKeys(v, set);
            }
          }
          return set;
        };

                const newUsed = collectUsedKeys({
          products: cleanData.products,
          approvedReviews: cleanData.approvedReviews,
          pendingReviews: cleanData.pendingReviews,
          shopSettings: cleanData.shopSettings
        });
        const r2AllKeys = [];
        for (const pfx of [`img/${slug}/`, `digital/${slug}/`]) {
          let cur;
          do {
            const listed = await env.MEDIA_BUCKET.list({ prefix: pfx, cursor: cur });
            listed.objects.forEach((o) => r2AllKeys.push(o.key));
            cur = listed.truncated ? listed.cursor : undefined;
          } while (cur);
        }
        const orphanedKeys = r2AllKeys.filter((key) => !newUsed.has(key));
        if (orphanedKeys.length > 0) {
          await env.MEDIA_BUCKET.delete(orphanedKeys);
        }

         await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(cleanData));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

            if (subPath === "/api/admin/import-kofi" && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        const body = await request.json().catch(() => ({}));
        if (!await isStoreAdminAuthorized(request, env, slug, meta, body.password)) {
          return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });
        }
        const shopUrl = String(body.shopUrl || "").trim().replace(/\/+$/, "");
        if (!/^https:\/\/(www\.)?ko-fi\.com\/[a-zA-Z0-9._-]+/i.test(shopUrl)) {
          return new Response(JSON.stringify({ error: "Enter a valid ko-fi.com link." }), { status: 400, headers: jsonHeaders });
        }
        const profileUrl = /\/s\/[a-z0-9]+/i.test(shopUrl) ? shopUrl : (shopUrl.endsWith("/shop") ? shopUrl : shopUrl + "/shop");
        const pageRes = await fetch(profileUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
        const html = await pageRes.text();
        const skipVerify = (await env.SHOP_DATA.get("platform:skip_kofi_verify")) === "true";
                const getMeta = (src, prop) => src.match(new RegExp(`(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)`, "i"))?.[1] || src.match(new RegExp(`content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, "i"))?.[1] || "";
        let bioHtml = html;
        if (!skipVerify && body.verifyCode && !bioHtml.includes(String(body.verifyCode))) {
          const shopOwner = html.match(/-\s*([^<'"]+?)(?:&#x27;|')s Ko-fi Shop/i)?.[1]?.toLowerCase().replace(/[^a-z0-9._-]/g, "");
          const pageId = html.match(/["']?pageId["']?\s*[:=]\s*["']([A-Z0-9]{6,16})["']/i)?.[1];
          for (const handle of [shopOwner, pageId].filter(Boolean)) {
            const pRes = await fetch(`https://ko-fi.com/${handle}`, { headers: { "User-Agent": "Mozilla/5.0" } });
            if (pRes.ok) {
              const pHtml = await pRes.text();
              if (pHtml.includes(String(body.verifyCode))) { bioHtml = pHtml; break; }
            }
          }
        }
        if (!skipVerify && body.verifyCode && !bioHtml.includes(String(body.verifyCode))) {
          return new Response(JSON.stringify({ error: `Code ${body.verifyCode} not found in your Ko-fi bio yet.` }), { status: 403, headers: jsonHeaders });
        }
        const items = [];
        const itemCodes = [...new Set([...html.matchAll(/\/s\/([a-z0-9]{8,14})/gi)].map(m => m[1]))].slice(0, 6);
        if (/\/s\/([a-z0-9]{8,14})/i.test(shopUrl)) {
          const singleCode = shopUrl.match(/\/s\/([a-z0-9]{8,14})/i)[1];
          if (!itemCodes.includes(singleCode)) itemCodes.unshift(singleCode);
        }
        for (const code of itemCodes.slice(0, 6)) {
          const itemRes = await fetch(`https://ko-fi.com/s/${code}`, { headers: { "User-Agent": "Mozilla/5.0" } });
          if (!itemRes.ok) continue;
          const itemHtml = await itemRes.text();
          const decodeHtml = (s) => String(s || "").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
          const title = decodeHtml(getMeta(itemHtml, "og:title")).replace(/\s*-\s*[^-]+'s Ko-fi Shop.*$/i, "").trim();
          if (!title) continue;
          const img = getMeta(itemHtml, "og:image");
          const desc = decodeHtml(getMeta(itemHtml, "og:description") || title).trim();
          const priceMatch = itemHtml.match(/(?:USD|GBP|EUR|CAD|AUD|\$|£|€)\s*([0-9]+(?:\.[0-9]{1,2})?)/);
          items.push({ name: title.slice(0, 90), price: priceMatch ? parseFloat(priceMatch[1]) : 5, stock: 10, images: img ? [img] : [], shortDesc: desc.slice(0, 100), fullDesc: desc });
        }
        return new Response(JSON.stringify({ items }), { headers: jsonHeaders });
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

          const reviewNotifyTo = (data.shopSettings?.contactEmail || meta.ownerEmail || "").trim();
          if (reviewNotifyTo) {
            await sendEmail(env, {
              to: reviewNotifyTo,
              subject: `New ${newReview.stars}-Star Review Waiting on ${meta.storeName}!`,
              html: `
                <div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                  <h2 style="color:#d85a82;margin-top:0;">New Customer Review!</h2>
                  <p><strong>${newReview.name}</strong> left a <strong>${newReview.stars}-star</strong> review on <strong>${meta.storeName}</strong>:</p>
                  <blockquote style="background:#fdf6f8;border-left:3px solid #d85a82;padding:10px 14px;margin:12px 0;font-style:italic;">"${newReview.comment}"</blockquote>
                  <p style="margin-top:20px;"><a href="${url.origin}/${slug}#admin" style="background:#d85a82;color:#fff;padding:10px 18px;border-radius:99px;text-decoration:none;font-weight:bold;">Review &amp; Approve</a></p>
                </div>
              `,
            });
          }

          return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 5B. STOREFRONT CONTACT FORM VIA RESEND (POST /<slug>/api/contact)
      if (subPath === "/api/contact" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta || !isStorePlanActive(meta)) {
            return new Response(JSON.stringify({ error: "Store unavailable." }), { status: 404, headers: jsonHeaders });
          }

          const ip = request.headers.get("CF-Connecting-IP") || "unknown";
          const contactRateKey = `contact_limit:${slug}:${ip}`;
          if (await env.SHOP_DATA.get(contactRateKey)) {
            return new Response(
              JSON.stringify({ error: "You've already sent a message recently. Please wait 10 minutes before sending another." }),
              { status: 429, headers: jsonHeaders }
            );
          }

          const body = await request.json();
          const token = body.turnstileToken;
          if (!token) {
            return new Response(JSON.stringify({ error: "Please complete the security check." }), { status: 400, headers: jsonHeaders });
          }

          const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: `secret=${encodeURIComponent(env.TURNSTILE_SECRET_KEY)}&response=${encodeURIComponent(token)}&remoteip=${encodeURIComponent(ip)}`,
          });
          const verifyOutcome = await verifyRes.json();
          if (!verifyOutcome.success) {
            return new Response(JSON.stringify({ error: "Security check failed. Please refresh and try again." }), { status: 403, headers: jsonHeaders });
          }

          const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
          const data = raw ? JSON.parse(raw) : {};
          const settings = normalizeShopSettings(data.shopSettings, meta.storeName);
          const recipient = (settings.contactEmail || meta.ownerEmail || "").trim();

          if (!recipient) {
            return new Response(JSON.stringify({ error: "This shop has not set up a contact email yet." }), { status: 400, headers: jsonHeaders });
          }

          const senderName = String(body.name || "").replace(/<[^>]*>?/gm, "").trim().slice(0, 80);
          const senderEmail = String(body.email || "").trim().slice(0, 120);
          const message = String(body.message || "").replace(/<[^>]*>?/gm, "").trim().slice(0, 2000);

          if (!senderName || !senderEmail.includes("@") || !message) {
            return new Response(JSON.stringify({ error: "Please fill out your name, email, and message." }), { status: 400, headers: jsonHeaders });
          }

          const sent = await sendEmail(env, {
            to: recipient,
            replyTo: senderEmail,
            subject: `New Message from ${senderName} via ${settings.storeName}`,
            html: `
              <div style="font-family:sans-serif;max-width:500px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
                <h2 style="color:#d85a82;margin-top:0;">New Shop Message</h2>
                <p><strong>From:</strong> ${senderName} (${senderEmail})</p>
                <div style="background:#fdf6f8;border:1px solid #f8dce4;border-radius:10px;padding:12px 14px;margin:14px 0;white-space:pre-line;line-height:1.5;">${message}</div>
                <p style="font-size:12px;color:#7a666d;margin-bottom:0;">Hit <strong>Reply</strong> to email ${senderName} back directly. Sent from ${settings.storeName} on MyLittleShopPage.</p>
              </div>
            `,
          });

          if (!sent) {
            return new Response(JSON.stringify({ error: "Could not deliver message right now. Please try again." }), { status: 502, headers: jsonHeaders });
          }

          await env.SHOP_DATA.put(contactRateKey, "1", { expirationTtl: 600 });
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

          const rawStore = await env.SHOP_DATA.get(`store:${slug}:data`);
          const parsedStore = rawStore ? JSON.parse(rawStore) : {};
          const shipCountry = (parsedStore.shopSettings?.shippingCountry || "").toUpperCase();
          const isUkStore = (meta.country || "US").toUpperCase() === "GB" || shipCountry === "GB";

          const planPriceId = isUkStore && env.STRIPE_PRICE_ID_20MO_GBP
            ? env.STRIPE_PRICE_ID_20MO_GBP
            : (env.STRIPE_PRICE_ID_20MO || env.STRIPE_PRICE_ID_30MO);
          if (!planPriceId) {
            return new Response(
              JSON.stringify({ error: "Subscription price ID (STRIPE_PRICE_ID_20MO) is not configured." }),
              { status: 500, headers: jsonHeaders }
            );
          }


          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "subscription");
          params.append("line_items[0][price]", planPriceId);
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

                      // 7A. PURCHASE PAID THEME OR ALL-ACCESS THEME BUNDLE (POST /<slug>/api/themes/buy)
      if (subPath === "/api/themes/buy" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });

          const body = await request.json().catch(() => ({}));
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const [themesRaw, bundleRaw] = await Promise.all([
            env.SHOP_DATA.get("platform:custom_themes"),
            env.SHOP_DATA.get("platform:theme_bundle")
          ]);
          const allThemes = themesRaw ? JSON.parse(themesRaw) : {};
          const bundle = bundleRaw ? JSON.parse(bundleRaw) : { enabled: false, label: "All-Access Theme Bundle", priceCents: 1500 };
          const { purchaseType, targetId } = body;

          let itemName = "";
          let priceCents = 0;

                    if (purchaseType === "single_theme") {
            const CORE_THEME_LABELS = {
              slate: "Midnight Slate", forest: "Forest & Brass", obsidian: "Obsidian Gold",
              valentine: "Valentine's", halloween: "Halloween", christmas: "Christmas"
            };
            const t = allThemes[targetId];
            if (t && t.live !== false && Number(t.priceCents || 0) > 0) {
              itemName = `Storefront Theme Unlock: ${t.label}`;
              priceCents = Number(t.priceCents);
            } else if (CORE_THEME_LABELS[targetId]) {
              itemName = `Storefront Theme Unlock: ${CORE_THEME_LABELS[targetId]}`;
              priceCents = 500;
                        } else {
            return new Response(JSON.stringify({ error: "This theme is not available for purchase." }), { status: 400, headers: jsonHeaders });
            }
          } else if (purchaseType === "bundle_themes") {
            if (!bundle.enabled) {
              return new Response(JSON.stringify({ error: "Theme bundle is not currently active." }), { status: 400, headers: jsonHeaders });
            }
            itemName = bundle.label || "All-Access Theme Bundle";
            priceCents = Number(bundle.priceCents || 1500);
          } else {
            return new Response(JSON.stringify({ error: "Invalid theme selection." }), { status: 400, headers: jsonHeaders });
          }

          const rawStoreTheme = await env.SHOP_DATA.get(`store:${slug}:data`);
          const parsedStoreTheme = rawStoreTheme ? JSON.parse(rawStoreTheme) : {};
          const shipCountryTheme = (parsedStoreTheme.shopSettings?.shippingCountry || "").toUpperCase();
          const isUkThemeStore = (meta.country || "US").toUpperCase() === "GB" || shipCountryTheme === "GB";

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "payment");
          params.append("line_items[0][price_data][currency]", isUkThemeStore ? "gbp" : "usd");
          params.append("line_items[0][price_data][product_data][name]", itemName);
          params.append("line_items[0][price_data][unit_amount]", String(priceCents));
          params.append("line_items[0][quantity]", "1");
          params.append("customer_email", meta.ownerEmail);
          params.append("metadata[store_slug]", slug);
          params.append("metadata[purchase_type]", purchaseType);
          params.append("metadata[target_id]", targetId || "");
          params.append("success_url", `${url.origin}/${slug}?theme_unlocked=true#admin`);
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

          const rawStoreGame = await env.SHOP_DATA.get(`store:${slug}:data`);
          const parsedStoreGame = rawStoreGame ? JSON.parse(rawStoreGame) : {};
          const shipCountryGame = (parsedStoreGame.shopSettings?.shippingCountry || "").toUpperCase();
          const isUkGameStore = (meta.country || "US").toUpperCase() === "GB" || shipCountryGame === "GB";

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "payment");
          params.append("line_items[0][price_data][currency]", isUkGameStore ? "gbp" : "usd");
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

                  // 8. STRIPE CONNECT EXPRESS ONBOARDING (POST /<slug>/api/stripe/connect)
      if (subPath === "/api/stripe/connect" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });

          const body = await request.json().catch(() => ({}));
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          let accountId = meta.stripeAccountId;

            if (!accountId) {
            const acctRes = await fetch(`https://${stripeHost}/v2/core/accounts`, {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                "Content-Type": "application/json",
                "Stripe-Version": "2026-11-18.preview",
              },
              body: JSON.stringify({
                contact_email: meta.ownerEmail || undefined,
                dashboard: "express",
                identity: {
                  country: (meta.country || "US").toLowerCase(),
                  entity_type: "individual",
                },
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
            if (!acctRes.ok || !acct.id) {
              return new Response(JSON.stringify({ error: acct.error?.message || "Could not create Stripe account." }), { status: 400, headers: jsonHeaders });
            }
            accountId = acct.id;
            meta.stripeAccountId = accountId;
            await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
            await env.SHOP_DATA.put(`connect_acct:${accountId}`, slug);
          }

          if (meta.stripeChargesEnabled) {
            const loginRes = await fetch(`https://${stripeHost}/v1/accounts/${encodeURIComponent(accountId)}/login_links`, {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                "Content-Type": "application/x-www-form-urlencoded",
              },
            });
            const loginData = await loginRes.json();
            if (loginRes.ok && loginData.url) {
              return new Response(JSON.stringify({ url: loginData.url }), { headers: jsonHeaders });
            }
          }

            const linkRes = await fetch(`https://${stripeHost}/v2/core/account_links`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/json",
              "Stripe-Version": "2026-11-18.preview",
            },
            body: JSON.stringify({
              account: accountId,
              use_case: {
                type: "account_onboarding",
                account_onboarding: {
                  refresh_url: `${url.origin}/${slug}#admin`,
                  return_url: `${url.origin}/${slug}?stripe_connected=true#admin`,
                },
              },
            }),
          });
          const link = await linkRes.json();
          if (!linkRes.ok || !link.url) {
            return new Response(JSON.stringify({ error: link.error?.message || "Could not start Stripe onboarding." }), { status: 400, headers: jsonHeaders });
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
          const ip = request.headers.get("CF-Connecting-IP") || "unknown";
          const body = await request.json().catch(() => ({}));
          const gameId = String(body.gameId || "");
          const beatenLevel = Number(body.beatenLevel) || 0;
          const claimLockKey = `claim_limit:${slug}:${gameId}:${ip}`;
          if (await env.SHOP_DATA.get(claimLockKey)) {
            return new Response(JSON.stringify({ error: "You've already claimed a reward for this game recently!" }), { status: 429, headers: jsonHeaders });
          }

          const storeData = rawData ? JSON.parse(rawData) : {};
          const settings = normalizeShopSettings(storeData.shopSettings, meta.storeName);
          const toggles = settings.gameToggles || {};

          const isPro = isStorePro(meta);
          const unlockedSet = new Set(getStoreUnlockedSlotIds(meta, isPro));
          const isCustomEligible = (meta.customOrders || []).some(o => o.id === gameId && o.status === "delivered" && o.file);
          const isPaidEligible = isPro && GAME_CATALOG.standard.some(g => g.id === gameId && unlockedSet.has(g.id));

          if (toggles[gameId] === false || (!isCustomEligible && !isPaidEligible)) {
            return new Response(JSON.stringify({ error: "This game promotion is no longer active." }), { status: 400, headers: jsonHeaders });
          }

          const rw = settings.customGameRewards && settings.customGameRewards[gameId];
          if (!rw || (rw.rewardType !== "digital_product" && !String(rw.code || "").trim())) {
            return new Response(JSON.stringify({ error: "No reward has been set for this game yet." }), { status: 400, headers: jsonHeaders });
          }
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
            await env.SHOP_DATA.put(claimLockKey, "1", { expirationTtl: 172800 });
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
          await env.SHOP_DATA.put(claimLockKey, "1", { expirationTtl: 172800 });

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

            // 8C. MEMBERSHIP SUBSCRIBE & MAGIC LINK
      if (subPath === "/api/membership/subscribe" && request.method === "POST") {
        try {
          const [meta, rawData] = await Promise.all([loadStoreMeta(slug), env.SHOP_DATA.get(`store:${slug}:data`)]);
          if (!meta || !isStorePro(meta) || !meta.stripeAccountId) {
            return new Response(JSON.stringify({ error: "Memberships are not available on this shop." }), { status: 400, headers: jsonHeaders });
          }
          const { tierLevel } = await request.json();
          const storeData = rawData ? JSON.parse(rawData) : {};
          const settings = normalizeShopSettings(storeData.shopSettings, meta.storeName);
          const tier = (settings.membership?.tiers || []).find(t => Number(t.level) === Number(tierLevel) && t.enabled !== false);
          if (!tier || !settings.membership?.enabled) {
            return new Response(JSON.stringify({ error: "Selected tier is unavailable." }), { status: 400, headers: jsonHeaders });
          }
          const maxSpots = Math.max(0, Number(tier.maxSpots || 0));
          if (maxSpots > 0) {
            const activeInTier = (Array.isArray(storeData.membersList) ? storeData.membersList : [])
              .filter(m => m && m.status === "active" && Number(m.tier) === Number(tier.level)).length;
            if (activeInTier >= maxSpots) {
              return new Response(JSON.stringify({ error: "Sorry, all spots for this VIP tier are currently full!" }), { status: 400, headers: jsonHeaders });
            }
          }

          const CURRENCY_BY_COUNTRY = { GB: "gbp", US: "usd", CA: "cad", AU: "aud", NZ: "nzd", IE: "eur", FR: "eur", DE: "eur", ES: "eur", IT: "eur", NL: "eur", JP: "jpy" };
          const storeCurrency = CURRENCY_BY_COUNTRY[(settings.shippingCountry || "US").toUpperCase()] || "usd";
          const mult = storeCurrency === "jpy" ? 1 : 100;
          const unitAmount = Math.max(100, Math.round((Number(tier.price) || 5) * mult));

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "subscription");
          params.append("line_items[0][price_data][currency]", storeCurrency);
          params.append("line_items[0][price_data][product_data][name]", `${settings.storeName} - ${tier.name} Membership`);
          params.append("line_items[0][price_data][recurring][interval]", "month");
          params.append("line_items[0][price_data][unit_amount]", String(unitAmount));
          params.append("line_items[0][quantity]", "1");
          params.append("metadata[store_slug]", slug);
          params.append("metadata[member_tier]", String(tier.level));
          params.append("metadata[member_tier_name]", String(tier.name || `Tier ${tier.level}`).slice(0, 60));
                    if (tier.collectAddress) {
            const homeCountry = (settings.shippingCountry || "US").toUpperCase();
            if (settings.internationalShipping) {
              const WORLD_COUNTRIES = [
                "US", "GB", "CA", "AU", "NZ", "IE", "FR", "DE", "ES", "IT",
                "NL", "BE", "AT", "PT", "SE", "NO", "DK", "FI", "CH", "PL",
                "CZ", "GR", "HU", "RO", "BG", "HR", "SK", "SI", "EE", "LV",
                "LT", "LU", "MT", "CY", "GI", "JP", "SG", "HK", "MY", "TH",
                "AE", "MX"
              ];
              const ordered = [homeCountry, ...WORLD_COUNTRIES.filter(c => c !== homeCountry)];
              ordered.forEach((code, idx) => {
                params.append(`shipping_address_collection[allowed_countries][${idx}]`, code);
              });
            } else {
              params.append("shipping_address_collection[allowed_countries][0]", homeCountry);
            }
          }
          params.append("subscription_data[metadata][store_slug]", slug);
          params.append("subscription_data[metadata][member_tier]", String(tier.level));
          params.append("success_url", `${url.origin}/${slug}?vip_joined=1`);
          params.append("cancel_url", `${url.origin}/${slug}`);

          const stripeRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
              "Stripe-Account": meta.stripeAccountId
            },
            body: params.toString()
          });
          const session = await stripeRes.json();
          if (!stripeRes.ok) return new Response(JSON.stringify({ error: session.error?.message || "Stripe error." }), { status: 400, headers: jsonHeaders });
          return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      if (subPath === "/api/membership/magic-link" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          const body = await request.json().catch(() => ({}));
          const email = String(body.email || "").trim().toLowerCase();
          if (!email || !email.includes("@")) {
            return new Response(JSON.stringify({ error: "Please enter a valid email." }), { status: 400, headers: jsonHeaders });
          }

          const mRaw = await env.SHOP_DATA.get(`member:${slug}:${email}`);
          if (mRaw && env.SESSION_SECRET) {
            const mRec = JSON.parse(mRaw);
            if (mRec.status === "active") {
              const expMs = Date.now() + 30 * 24 * 3600 * 1000;
              const token = await signMemberToken(slug, email, mRec.tier, expMs, env.SESSION_SECRET);
              const magicUrl = `${url.origin}/${slug}/api/membership/verify?token=${encodeURIComponent(token)}`;
              await sendEmail(env, {
                to: email,
                subject: `Your VIP Member Access Link for ${meta.storeName}`,
                html: `<div style="font-family:sans-serif;max-width:460px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;text-align:center;">
                  <h2 style="color:#d85a82;margin-top:0;">Unlock Your VIP Perks</h2>
                  <p>Tap the button below to unlock your <strong>${mRec.tierName || "Tier " + mRec.tier}</strong> downloads and member discounts on <strong>${meta.storeName}</strong>:</p>
                  <p style="margin:22px 0;"><a href="${magicUrl}" style="background:#d85a82;color:#fff;padding:12px 24px;border-radius:99px;text-decoration:none;font-weight:bold;">Unlock VIP Access</a></p>
                  <p style="font-size:12px;color:#7a666d;">No password needed! This link unlocks your browser automatically.</p>
                </div>`
              });
            }
          }
          return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

            if (subPath === "/api/membership/verify" && request.method === "GET") {
        const token = url.searchParams.get("token") || "";
        const verified = env.SESSION_SECRET ? await verifyMemberToken(slug, token, env.SESSION_SECRET) : null;
        if (!verified) {
          return Response.redirect(`${url.origin}/${slug}?vip_error=1`, 302);
        }
        const headers = new Headers({ Location: `${url.origin}/${slug}?vip_unlocked=1` });
        headers.append("Set-Cookie", buildMemberCookie(slug, token, url.protocol === "https:"));
        return new Response(null, { status: 302, headers });
      }

      if (subPath === "/api/membership/download" && request.method === "POST") {
        try {
          const [meta, rawData] = await Promise.all([loadStoreMeta(slug), env.SHOP_DATA.get(`store:${slug}:data`)]);
          if (!meta || !isStorePro(meta)) return new Response(JSON.stringify({ error: "Unavailable." }), { status: 403, headers: jsonHeaders });
          const vipCookie = getCookie(request, `vip_session_${slug}`);
          const verified = (vipCookie && env.SESSION_SECRET) ? await verifyMemberToken(slug, vipCookie, env.SESSION_SECRET) : null;
          if (!verified) return new Response(JSON.stringify({ error: "Please unlock your VIP email first." }), { status: 401, headers: jsonHeaders });

          const mRaw = await env.SHOP_DATA.get(`member:${slug}:${verified.email}`);
          const mRec = mRaw ? JSON.parse(mRaw) : null;
          if (!mRec || mRec.status !== "active") return new Response(JSON.stringify({ error: "Membership inactive." }), { status: 403, headers: jsonHeaders });

          const { productId } = await request.json();
          const storeData = rawData ? JSON.parse(rawData) : {};
          const prod = (storeData.products || []).find(p => String(p.id) === String(productId) && p.productType === "digital");
          const reqTier = Number(prod?.memberTier || 0);
          if (!prod || !prod.digitalFileId || reqTier <= 0 || mRec.tier < reqTier) {
            return new Response(JSON.stringify({ error: "Your tier does not include this download." }), { status: 403, headers: jsonHeaders });
          }

          const dlToken = `vip_${Date.now()}_${crypto.randomUUID().slice(0, 12)}`;
          await env.SHOP_DATA.put(`dl_token:${slug}:${dlToken}`, JSON.stringify({ fileId: prod.digitalFileId, memberEmail: mRec.email }), { expirationTtl: 86400 });
          const dlUrl = `/${slug}/download/${dlToken}`;

          const mailThrottleKey = `vip_dl_mail:${slug}:${mRec.email}:${prod.id}`;
          if (!(await env.SHOP_DATA.get(mailThrottleKey))) {
            await env.SHOP_DATA.put(mailThrottleKey, "1", { expirationTtl: 3600 });
            const storeName = storeData.shopSettings?.storeName || meta.storeName || slug;
            const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
            await sendEmail(env, {
              to: mRec.email,
              subject: `Your VIP Download: ${prod.name} (${storeName})`,
              html: `<div style="font-family:sans-serif;max-width:460px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;text-align:center;">
                <h2 style="color:#d85a82;margin-top:0;">Your VIP Download Is Ready!</h2>
                <p>Here is a backup link to download <strong>${esc(prod.name)}</strong> from <strong>${esc(storeName)}</strong>:</p>
                <p style="margin:22px 0;"><a href="${url.origin}${dlUrl}" style="background:#d85a82;color:#fff;padding:12px 24px;border-radius:99px;text-decoration:none;font-weight:bold;">Download ${esc(prod.name)}</a></p>
                <p style="font-size:12px;color:#7a666d;">This backup link stays active for 24 hours, and you can also re-download anytime directly on the shop page.</p>
              </div>`
            });
          }

          return new Response(JSON.stringify({ url: dlUrl, name: prod.name }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      if (subPath === "/api/membership/portal" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta || !meta.stripeAccountId) return new Response(JSON.stringify({ error: "Unavailable." }), { status: 400, headers: jsonHeaders });
          const vipCookie = getCookie(request, `vip_session_${slug}`);
          const verified = (vipCookie && env.SESSION_SECRET) ? await verifyMemberToken(slug, vipCookie, env.SESSION_SECRET) : null;
          if (!verified) return new Response(JSON.stringify({ error: "Please unlock your VIP email first." }), { status: 401, headers: jsonHeaders });

          const mRaw = await env.SHOP_DATA.get(`member:${slug}:${verified.email}`);
          const mRec = mRaw ? JSON.parse(mRaw) : null;
          if (!mRec || !mRec.customerId) {
            return new Response(JSON.stringify({ error: "Portal unavailable — check your Stripe receipt email to manage your subscription." }), { status: 400, headers: jsonHeaders });
          }

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("customer", mRec.customerId);
          params.append("return_url", `${url.origin}/${slug}`);
          const pRes = await fetch(`https://${stripeHost}/v1/billing_portal/sessions`, {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
              "Content-Type": "application/x-www-form-urlencoded",
              "Stripe-Account": meta.stripeAccountId
            },
            body: params.toString()
          });
          const pData = await pRes.json();
          if (!pRes.ok || !pData.url) return new Response(JSON.stringify({ error: pData.error?.message || "Could not open portal." }), { status: 400, headers: jsonHeaders });
          return new Response(JSON.stringify({ url: pData.url }), { headers: jsonHeaders });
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
              const isPro = isStorePro(meta);
              const unlockedSet = new Set(getStoreUnlockedSlotIds(meta, isPro));
              const isCustomOk = Array.isArray(meta.customOrders)
                && meta.customOrders.some(o => o.id === tok.gameId && o.status === "delivered" && o.file);
              const isPaidOk = isPro && GAME_CATALOG.standard.some(g => g.id === tok.gameId && unlockedSet.has(g.id));
              const stillActiveGame = toggles[tok.gameId] !== false && (isCustomOk || isPaidOk);
              const currentRw = stillActiveGame
                ? (settings.customGameRewards && settings.customGameRewards[tok.gameId])
                : null;

              if (stillActiveGame && tok.rewardType === "digital_product" && currentRw?.rewardType === "digital_product" && String(currentRw.freeProductId) === String(tok.freeProductId)) {
                freeGiftProductId = String(tok.freeProductId);
                activeTokenRecord = tok;
              } else if (stillActiveGame) {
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
          const mult = storeCurrency === "jpy" ? 1 : 100;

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

            const unitAmountCents = isWonFreeGift ? 0 : Math.round(Math.max(0.5, Number(dbProd.price) || 0) * mult);
            subtotalCents += unitAmountCents * qty;
            validatedItems.push({
              id: String(dbProd.id),
              cleanName: dbProd.name,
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
                    let vipFreeShipping = false;
          const vipCookie = getCookie(request, `vip_session_${slug}`);
          if (isStorePro(meta) && settings.membership?.enabled && vipCookie && env.SESSION_SECRET) {
            const verified = await verifyMemberToken(slug, vipCookie, env.SESSION_SECRET);
            if (verified) {
              const mRaw = await env.SHOP_DATA.get(`member:${slug}:${verified.email}`);
              const mRec = mRaw ? JSON.parse(mRaw) : null;
              if (mRec && mRec.status === "active") {
                const tierObj = (settings.membership.tiers || []).find(t => Number(t.level) === Number(mRec.tier) && t.enabled !== false);
                if (tierObj) {
                  const vipDisc = Number(tierObj.discountPct || 0);
                  if (vipDisc > discountPct) {
                    discountPct = Math.min(90, vipDisc);
                  }
                  if (tierObj.freeShipping) vipFreeShipping = true;
                }
              }
            }
          }

          if (discountPct > 0) {
            subtotalCents = 0;
            for (const item of validatedItems) {
              if (!item.isWonFreeGift) {
                item.unitAmountCents = Math.max(50, Math.round(item.unitAmountCents * (1 - discountPct / 100)));
                item.name = `${item.name} (${discountPct}% Off${cleanPromo ? " - " + cleanPromo : " - VIP"})`;
              }
              subtotalCents += item.unitAmountCents * item.qty;
            }
          }

          const hasPhysicalItems = validatedItems.some(i => !i.isDigital);
          const physicalSubtotalCents = validatedItems.filter(i => !i.isDigital).reduce((s, i) => s + i.unitAmountCents * i.qty, 0);
          const freeThresholdCents = Math.round(Number(settings.freeShippingThreshold ?? 50) * mult);
          const flatRateCents = Math.round(Number(settings.flatShippingRate ?? 6) * mult);
          const shippingCents = (vipFreeShipping || !hasPhysicalItems || freeThresholdCents === 0 || physicalSubtotalCents >= freeThresholdCents) ? 0 : flatRateCents;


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
              name: i.cleanName || i.name,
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

                            // 9A-2. UPLOAD SINGLE PRODUCT IMAGE TO R2 (POST /<slug>/api/admin/upload-image)
      if (subPath === "/api/admin/upload-image" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          const formData = await request.formData();
          const pwd = String(formData.get("password") || "");
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, pwd);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const file = formData.get("file");
          if (!file || typeof file === "string") {
            return new Response(JSON.stringify({ error: "No image uploaded." }), { status: 400, headers: jsonHeaders });
          }
          if (file.size > 5 * 1024 * 1024) {
            return new Response(JSON.stringify({ error: "Image too large (max 5MB)." }), { status: 400, headers: jsonHeaders });
          }

          const id = `${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
          const bytes = await file.arrayBuffer();
          await env.MEDIA_BUCKET.put(`img/${slug}/${id}`, bytes, {
            httpMetadata: { contentType: file.type || "image/webp" }
          });

          return new Response(JSON.stringify({ success: true, url: `/${slug}/img/${id}` }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 9A-3. IMMEDIATE R2 IMAGE CLEANUP FOR REMOVED/REPLACED/DISCARDED UPLOADS
      if (subPath === "/api/admin/delete-images" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          const body = await request.json().catch(() => ({}));
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const urls = Array.isArray(body.urls) ? body.urls : [];
          const prefix = `/${slug}/img/`;
          const keysToDelete = urls
            .filter(u => typeof u === "string" && u.startsWith(prefix))
            .map(u => `img/${slug}/${u.slice(prefix.length).replace(/[^a-zA-Z0-9_-]/g, "")}`)
            .filter(k => k.length > `img/${slug}/`.length);

          if (keysToDelete.length > 0) {
            await env.MEDIA_BUCKET.delete(keysToDelete);
          }
          return new Response(JSON.stringify({ success: true, deleted: keysToDelete.length }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 9B. UPLOAD PRIVATE DIGITAL FILE TO R2 (POST /s/<slug>/api/admin/upload-digital)
      if (subPath === "/api/admin/upload-digital" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
          if (!meta) return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
          const authorized = await isStoreAdminAuthorized(request, env, slug, meta, "");
          if (!authorized) return new Response(JSON.stringify({ error: "Unauthorized." }), { status: 401, headers: jsonHeaders });

          const formData = await request.formData();
          const file = formData.get("file");
          if (!file || typeof file === "string") {

            return new Response(JSON.stringify({ error: "No file uploaded." }), { status: 400, headers: jsonHeaders });
          }
          const fileId = `dig_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
          const cleanName = String(file.name || "digital-product").slice(0, 120);
          const cleanMime = String(file.type || "application/octet-stream").slice(0, 80);
          await env.MEDIA_BUCKET.put(`digital/${slug}/${fileId}`, file.stream(), {
            httpMetadata: { contentType: cleanMime },
            customMetadata: { fileName: cleanName }
          });
          return new Response(JSON.stringify({ success: true, fileId, fileName: cleanName }), { headers: jsonHeaders });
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
      const [meta, rawData, themesRaw] = await Promise.all([
        loadStoreMeta(slug),
        env.SHOP_DATA.get(`store:${slug}:data`),
        env.SHOP_DATA.get("platform:custom_themes")
      ]);
      if (!meta) {
        return Response.redirect(`${url.origin}/?notfound=${encodeURIComponent(slug)}`, 302);
      }

      const parsedData = rawData ? JSON.parse(rawData) : {};
      const customThemes = themesRaw ? JSON.parse(themesRaw) : {};
      const settings = normalizeShopSettings(parsedData.shopSettings, meta.storeName);

            const CORE_THEMES = {
        pink:      { bg: "#fdf6f8", card: "#ffffff", primary: "#d85a82", soft: "#f8dce4", accent: "#b76e79", text: "#3a2e32", muted: "#7a666d" },
        minimal:   { bg: "#f8fafc", card: "#ffffff", primary: "#1e293b", soft: "#e2e8f0", accent: "#475569", text: "#0f172a", muted: "#64748b" },
        slate:     { bg: "#f1f5f9", card: "#ffffff", primary: "#1d4ed8", soft: "#dbeafe", accent: "#0f172a", text: "#0f172a", muted: "#475569" },
        forest:    { bg: "#f4f7f4", card: "#ffffff", primary: "#1b4332", soft: "#d8e6df", accent: "#b08938", text: "#14261c", muted: "#4a6356" },
        obsidian:  { bg: "#111317", card: "#1c1f26", primary: "#eab308", soft: "#2e333d", accent: "#ca8a04", text: "#f8fafc", muted: "#9ca3af" },
        valentine: { bg: "#fff0f4", card: "#ffffff", primary: "#e11d48", soft: "#fecdd3", accent: "#db2777", text: "#4c0519", muted: "#881337" },
        halloween: { bg: "#1c1624", card: "#271f33", primary: "#f97316", soft: "#4c1d95", accent: "#a855f7", text: "#f8fafc", muted: "#cbd5e1" },
        christmas: { bg: "#f4fbf7", card: "#ffffff", primary: "#b91c1c", soft: "#fde2e2", accent: "#15803d", text: "#1e293b", muted: "#475569" }
      };

      const isPro = isStorePro(meta);
      const unlockedThemes = isPro
        ? [...new Set([...ALL_CORE_THEME_IDS, ...(meta.unlockedThemes || []), ...Object.keys(customThemes)])]
        : [...new Set([...FREE_THEME_IDS, ...(meta.unlockedThemes || [])])];

      let themeKey = settings.siteTheme || "pink";
      if (!isPro && !unlockedThemes.includes(themeKey)) {
        themeKey = "pink";
      }

      const activePalette = CORE_THEMES[themeKey] || customThemes[themeKey] || CORE_THEMES.pink;
      const themeHex = activePalette.primary || "#d85a82";

      const FREE_BORDERS = new Set(["none", "classic", "shimmer"]);
      const VALID_BORDERS = new Set(["none", "classic", "shimmer", "dual", "prism", "sparkle"]);
      let borderStyle = VALID_BORDERS.has(settings.bannerBorderStyle) ? settings.bannerBorderStyle : "classic";
      if (!isPro && !FREE_BORDERS.has(borderStyle)) borderStyle = "classic";

      const borderVars = [
        isPro && settings.bannerBorderColor ? `--banner-anim-color: ${settings.bannerBorderColor};` : "",
        isPro && Number(settings.bannerBorderSpeed) >= 1 && Number(settings.bannerBorderSpeed) <= 30
          ? `--banner-anim-speed: ${Number(settings.bannerBorderSpeed)}s;`
          : ""
      ].filter(Boolean).join(" ");

            const prodParam = url.searchParams.get("product");
      const sharedProd = prodParam
        ? (parsedData.products || []).find(p => String(p.id) === prodParam && (p.category || "").trim().toUpperCase() !== "HIDE")
        : null;

      const CURRENCY_SYMBOLS = { GB: "£", GI: "£", JP: "¥", IE: "€", AT: "€", BE: "€", HR: "€", CY: "€", EE: "€", FI: "€", FR: "€", DE: "€", GR: "€", IT: "€", LV: "€", LT: "€", LU: "€", MT: "€", NL: "€", PT: "€", SK: "€", SI: "€", ES: "€" };
      const sym = CURRENCY_SYMBOLS[(settings.shippingCountry || "US").toUpperCase()] || "$";

      const shopTitle = sharedProd
        ? `${sharedProd.name} (${sym}${Number(sharedProd.price || 0).toFixed(2)}) | ${settings.storeName}`
        : `${settings.storeName} | Official Store`;
      const shopDesc = sharedProd
        ? (sharedProd.shortDesc || sharedProd.fullDesc || settings.welcomeText || "Handmade goods and boutique favorites.").replace(/\s+/g, " ").trim().slice(0, 200)
        : (settings.welcomeText || "Handmade goods and boutique favorites.").replace(/\s+/g, " ").trim().slice(0, 200);
      const shopUrl = sharedProd
        ? `${url.origin}/${slug}?product=${encodeURIComponent(sharedProd.id)}`
        : `${url.origin}/${slug}`;

      const rawBanner = settings.bannerUrl && !settings.bannerUrl.includes("placehold.co") ? settings.bannerUrl : "";
      const firstProdImg = (parsedData.products || []).find(p => p.image && !p.image.includes("placehold.co"))?.image || "";
      const prodImg = sharedProd && sharedProd.image && !sharedProd.image.includes("placehold.co") ? sharedProd.image : "";
      const chosenImg = prodImg || rawBanner || firstProdImg || `${url.origin}/favicon.png.png`;
      const shopImage = chosenImg.startsWith("http") ? chosenImg : `${url.origin}${chosenImg.startsWith("/") ? "" : "/"}${chosenImg}`;

            const escAttr = (s) => String(s || "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

      const assetRes = await env.ASSETS.fetch(new Request(`${url.origin}/index.html`));
      let html = await assetRes.text();

      const dynamicHeadTags = `
    <title>${escAttr(shopTitle)}</title>
    <meta name="description" content="${escAttr(shopDesc)}">
    <meta name="theme-color" content="${escAttr(themeHex)}">
    <link rel="canonical" href="${escAttr(shopUrl)}">
    <meta property="og:type" content="website">
    <meta property="og:site_name" content="${escAttr(settings.storeName)}">
    <meta property="og:title" content="${escAttr(shopTitle)}">
    <meta property="og:description" content="${escAttr(shopDesc)}">
    <meta property="og:image" content="${escAttr(shopImage)}">
    <meta property="og:image:alt" content="${escAttr(settings.storeName)} Banner">
    <meta property="og:url" content="${escAttr(shopUrl)}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escAttr(shopTitle)}">
    <meta name="twitter:description" content="${escAttr(shopDesc)}">
    <meta name="twitter:image" content="${escAttr(shopImage)}">`;

    const ssrThemeStyle = `
    <style id="ssr-theme-vars">
      :root {
        --bg-color: ${escAttr(activePalette.bg)};
        --card-bg: ${escAttr(activePalette.card)};
        --primary-pink: ${escAttr(activePalette.primary)};
        --soft-pink: ${escAttr(activePalette.soft)};
        --rose-gold: ${escAttr(activePalette.accent)};
        --text-dark: ${escAttr(activePalette.text)};
        --text-muted: ${escAttr(activePalette.muted || activePalette.text)};
      }
    </style>`;

      const freeThresh = Number(settings.freeShippingThreshold ?? 50);
      const flatRate = Number(settings.flatShippingRate ?? 6);
      const shipCountry = (settings.shippingCountry || "US").toUpperCase();
      const countryLabels = {
        US: "USA", GB: "UK", CA: "Canada", AU: "Australia", NZ: "New Zealand",
        IE: "Ireland", AT: "Austria", BE: "Belgium", BG: "Bulgaria", HR: "Croatia",
        CY: "Cyprus", CZ: "Czech Republic", DK: "Denmark", EE: "Estonia", FI: "Finland",
        FR: "France", DE: "Germany", GI: "Gibraltar", GR: "Greece", HK: "Hong Kong",
        HU: "Hungary", IT: "Italy", JP: "Japan", LV: "Latvia", LI: "Liechtenstein",
        LT: "Lithuania", LU: "Luxembourg", MY: "Malaysia", MT: "Malta", MX: "Mexico",
        NL: "Netherlands", NO: "Norway", PL: "Poland", PT: "Portugal", RO: "Romania",
        SG: "Singapore", SK: "Slovakia", SI: "Slovenia", ES: "Spain", SE: "Sweden",
        CH: "Switzerland", TH: "Thailand", AE: "UAE"
      };
      const shipLabel = countryLabels[shipCountry] || shipCountry;
      const regionPrefix = settings.internationalShipping ? "Worldwide shipping" : `${shipLabel} shipping only`;
      const shippingHtml = freeThresh === 0
        ? `${escAttr(regionPrefix)} • <strong style="font-weight:700; text-decoration:underline; text-underline-offset:3px;">FREE shipping</strong> on all orders!`
        : `${escAttr(regionPrefix)} • Free shipping on orders over <strong style="font-weight:700; text-decoration:underline; text-underline-offset:3px;">${sym}${freeThresh.toFixed(2)}</strong> (${sym}${flatRate.toFixed(2)} flat rate under ${sym}${freeThresh.toFixed(2)})`;

      const activeAnns = (settings.announcements || []).filter(a => a && a.active !== false && a.text && a.text.trim());
      const tickerItems = [
        `<span>${shippingHtml}</span>`,
        ...activeAnns.map(a => `<span>${escAttr(a.text.trim())}</span>`)
      ];
      if (tickerItems.length === 1) tickerItems.push(`<span>${shippingHtml}</span>`);
      const itemsHtml = tickerItems.join('<span class="announcement-sep">•</span>');
      const ssrAnnouncementHtml = `<div class="announcement-ticker-wrap"><div class="announcement-ticker-track"><div class="announcement-ticker-group">${itemsHtml}</div><div class="announcement-ticker-group" aria-hidden="true">${itemsHtml}</div></div></div>`;

      const defaultSocials = [
        { label: "YouTube", url: "https://youtube.com", enabled: true, style: "yt" },
        { label: "Instagram", url: "https://instagram.com", enabled: true, style: "pill" },
        { label: "Ko-fi", url: "https://ko-fi.com", enabled: true, style: "pill" }
      ];
      const socialList = Array.isArray(settings.socialLinks) && settings.socialLinks.length > 0
        ? settings.socialLinks
        : defaultSocials;
      const ssrSocialsHtml = socialList
        .filter(l => l && l.enabled !== false && l.url && l.url.trim())
        .map(l => `<a href="${escAttr(l.url.trim())}" target="_blank" rel="noopener" class="${l.style === "yt" ? "yt-btn" : "social-pill-btn"}">${escAttr(l.label)}</a>`)
        .join("");

      const rawProds = Array.isArray(parsedData.products) ? parsedData.products : [];
      let ssrVisibleProds = rawProds.filter(p => (p.category || "").trim().toUpperCase() !== "HIDE");
      if (!isPro) {
        let digCount = 0;
        ssrVisibleProds = ssrVisibleProds.filter(p => {
          if (p.productType !== "digital") return true;
          if (digCount < 1) { digCount++; return true; }
          return false;
        }).slice(0, 5);
      }

      const ssrCategories = (Array.isArray(parsedData.categories) ? parsedData.categories : [])
        .filter(cat => cat.trim().toUpperCase() !== "HIDE" && ssrVisibleProds.some(p => (p.category || "").trim() === cat));
      const ssrCategoryHtml = ssrCategories.length > 0
        ? ["All", ...ssrCategories].map((cat, idx) =>
            `<button type="button" class="category-pill ${idx === 0 ? "active" : ""}" onclick="selectCategory('${escAttr(cat).replace(/'/g, "\\'")}')">${escAttr(cat)}</button>`
          ).join("")
        : "";

      const isVac = Boolean(settings.vacationMode);
      const isSsrInStock = (p) => p.productType === "digital" || (p.stock !== undefined ? Number(p.stock) : 99) > 0;
      const sortedSsrProds = [
        ...ssrVisibleProds.filter(isSsrInStock),
        ...ssrVisibleProds.filter((p) => !isSsrInStock(p))
      ];
      const remainingSsr = Math.max(0, sortedSsrProds.length - 9);
      const ssrProductsHtml = sortedSsrProds.slice(0, 9).map(item => {
        const isDigital = item.productType === "digital";
        const stock = isDigital ? 999 : (item.stock !== undefined ? Number(item.stock) : 99);
        const isOut = !isDigital && stock <= 0;
        const reqTier = isDigital ? Number(item.memberTier || 0) : 0;
        const stockLabel = isDigital
          ? reqTier > 0
            ? `<span style="background:var(--soft-pink); color:var(--primary-pink); padding:2px 8px; border-radius:99px; font-weight:600; font-size:0.72rem;">Free for Tier ${reqTier}+ VIP</span>`
            : `<span style="background:var(--soft-pink); color:var(--primary-pink); padding:2px 8px; border-radius:99px; font-weight:600; font-size:0.72rem;">Digital Download</span>`
          : isOut
            ? `<span style="color:#c04055; font-weight:600; font-size:0.78rem;">Sold Out</span>`
            : `<span style="color:var(--rose-gold); font-weight:500; font-size:0.78rem;">Only ${stock} left in stock!</span>`;

        const btnDisabled = isOut || isVac;
        const btnText = isOut ? "Sold Out" : (isVac ? "Shop on Break" : (reqTier > 0 && Number(item.price) <= 0 ? `Tier ${reqTier}+ Only` : "Add to Basket"));
        const btnAction = reqTier > 0 && Number(item.price) <= 0 ? `openVipClubModal()` : `addToBasket('${escAttr(item.id)}')`;

        return `
        <div class="product-card" id="${escAttr(item.id)}" style="${isOut ? "opacity:0.75;" : ""}">
          <div class="clickable-area" onclick="openModal('${escAttr(item.id)}')">
            <img src="${escAttr(item.image)}" alt="${escAttr(item.name)}" class="product-img" loading="lazy">
            <div class="product-info">
              <h3 class="product-title">${escAttr(item.name)}</h3>
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                <span class="view-details-hint" style="margin:0;">Click for details</span>
                ${stockLabel}
              </div>
              <p class="product-desc">${escAttr(item.shortDesc)}</p>
            </div>
          </div>
          <div class="product-footer">
            <span class="price">${sym}${Number(item.price || 0).toFixed(2)}</span>
            <button class="btn-pink" ${btnDisabled ? 'disabled style="background:#ccc; cursor:not-allowed;"' : ""} onclick="${btnAction}">${btnText}</button>
          </div>
        </div>`;
      }).join("");

        html = html
        .replace(/<title>[\s\S]*?<\/title>/i, "")
        .replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, "")
        .replace(/<meta[^>]+(?:name|property)=["'](?:description|theme-color|og:[^"']+|twitter:[^"']+)["'][^>]*>/gi, "")
        .replace(/<head>/i, `<head>\n${dynamicHeadTags}`)
        .replace(/<\/head>/i, `${ssrThemeStyle}\n</head>`)
        .replace(
          /(<div id="topAnnouncementBar" class="top-announcement-bar">)[\s\S]*?(<\/div>)/i,
          `$1${ssrAnnouncementHtml}$2`
        )
        .replace(
          /class="banner-frame border-classic" id="mainBannerFrame"/i,
          `class="banner-frame border-${escAttr(borderStyle)}" id="mainBannerFrame"${borderVars ? ` style="${escAttr(borderVars)}"` : ""}`
        )
        .replace(
          /(<p id="channelWelcomeText">)[\s\S]*?(<\/p>)/i,
          `$1${escAttr(settings.welcomeText)}$2`
        )
        .replace(
          /(<span id="dynamicSocialLinks"[^>]*>)[\s\S]*?(<\/span>)/i,
          `$1${ssrSocialsHtml}$2`
        )
        .replace(
          /(<h2 class="section-title" id="shopSectionTitle">)[\s\S]*?(<\/h2>)/i,
          `$1${escAttr(settings.shopSectionTitle)}$2`
        )
        .replace(
          /<div class="category-filter-bar" id="categoryFilterBar"><\/div>/i,
          `<div class="category-filter-bar" id="categoryFilterBar">${ssrCategoryHtml}</div>`
        )
         .replace(
          /<div class="product-grid" id="productGrid"><\/div>/i,
          `<div class="product-grid" id="productGrid">${ssrProductsHtml}</div>`
        )
        .replace(
          /<div id="loadMoreWrap" style="text-align:center; margin-top:26px; display:none;"><\/div>/i,
          remainingSsr > 0
            ? `<div id="loadMoreWrap" style="text-align:center; margin-top:26px;"><button type="button" class="social-pill-btn" style="cursor:pointer; font-family:'Poppins',sans-serif; padding:10px 24px;" onclick="loadMoreProducts()">Show More (${remainingSsr} remaining)</button></div>`
            : `<div id="loadMoreWrap" style="text-align:center; margin-top:26px; display:none;"></div>`
        )
        .replace(
          /(<h2 class="section-title" id="reviewsSectionTitle">)[\s\S]*?(<\/h2>)/i,
          `$1${escAttr(settings.reviewsSectionTitle)}$2`
        );

      if (settings.bannerUrl) {
        html = html.replace(
          /(id="mainHeaderBannerImg"[^>]*?)src="[^"]*"/i,
          `$1src="${escAttr(settings.bannerUrl)}"`
        );
      }

      if (!settings.youtubeChannelId) {
        html = html.replace(
          /id="open-comments-btn" style="/i,
          `id="open-comments-btn" style="display:none; `
        );
      }
      return new Response(html, {
        status: assetRes.status,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store, must-revalidate"
        }
      });
    }

    if (url.pathname === "/" || url.pathname === "") {
      const assetRes = await env.ASSETS.fetch(new Request(`${url.origin}/landing.html`));
      const headers = new Headers(assetRes.headers);
      headers.set("Cache-Control", "no-store, must-revalidate");
      return new Response(assetRes.body, { status: assetRes.status, headers });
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
  if (usedBaseCode && usedBaseCode !== "undefined" && buyerEmail) {
    await env.SHOP_DATA.put(`used_promo:${slug}:${usedBaseCode}:${buyerEmail}`, "1", { expirationTtl: 7776000 });
  }

  const freshRaw = await env.SHOP_DATA.get(`store:${slug}:data`);
  const data = JSON.parse(freshRaw || raw);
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

    const escHtml = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const metaRaw = await env.SHOP_DATA.get(`store:${slug}:meta`);
  const meta = metaRaw ? JSON.parse(metaRaw) : null;
  const ownerRecipient = (meta?.ownerEmail || data.shopSettings?.contactEmail || "").trim();
  const storeName = data.shopSettings?.storeName || meta?.storeName || slug;
  const safeCustomerName = escHtml(shipping.name || session.customer_details?.name || "Customer");
  const safeBuyerEmail = escHtml(buyerEmail || "No email");
  const safeNote = escHtml(session.metadata?.order_note || "");
  const safeAddrHtml = escHtml(addrLines).replace(/\n/g, "<br>");
  const baseUrl = origin || env.SITE_URL || "";

  if (ownerRecipient) {
    const orderTotal = ((session.amount_total || 0) / 100).toFixed(2);
    const currencyCode = (session.currency || "usd").toUpperCase();
    const itemsListHtml = orderItems
      .map((i) => `<li>${i.qty}x ${escHtml(i.name || i.id)}</li>`)
      .join("");
    const noteHtml = safeNote
      ? `<p style="background:#fff0f5;padding:10px;border-radius:8px;border:1px solid #f8dce4;"><strong>Customer Note:</strong> ${safeNote}</p>`
      : "";
    const shipHtml = safeAddrHtml
      ? `<p><strong>Shipping Address:</strong><br>${safeAddrHtml}</p>`
      : `<p><em>Digital-only order (no shipping required).</em></p>`;

    await sendEmail(env, {
      to: ownerRecipient,
      subject: `New Order on ${storeName}! (${currencyCode} ${orderTotal})`,
      html: `
        <div style="font-family:sans-serif;max-width:500px;margin:auto;padding:24px;border:1px solid #f8dce4;border-radius:16px;">
          <h2 style="color:#d85a82;margin-top:0;">You Made a Sale!</h2>
          <p><strong>Customer:</strong> ${safeCustomerName} (${safeBuyerEmail})</p>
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
    const customerFirstName = escHtml(String(shipping.name || session.customer_details?.name || "there").trim().split(/\s+/)[0]);

    const itemsListHtml = orderItems
      .map((i) => `<li style="margin-bottom:6px;color:#3a2e32;"><strong>${i.qty}x</strong> ${escHtml(i.name || i.id)}</li>`)
      .join("");

    const noteHtml = safeNote
      ? `<div style="background:#fff9fb;border:1px solid #f8dce4;border-radius:10px;padding:10px 12px;margin:14px 0;font-size:13px;color:#3a2e32;">
           <strong style="color:#d85a82;">Your Order Note:</strong> ${safeNote}
         </div>`
      : "";

    const shipConfirmHtml = safeAddrHtml
      ? `<div style="background:#ffffff;border:1px solid #f8dce4;border-radius:12px;padding:12px 14px;margin:14px 0;">
           <div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:0.06em;color:#b76e79;margin-bottom:4px;">Shipping To</div>
           <div style="font-size:13.5px;color:#3a2e32;line-height:1.5;">${safeAddrHtml}</div>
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
