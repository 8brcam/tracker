export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // =========================================================================
    // HELPERS & CRYPTO UTILITIES
    // =========================================================================
    const jsonHeaders = { "Content-Type": "application/json" };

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
      return `bd_session_${slug}=${encodeURIComponent(token)}; Path=/s/${slug}; HttpOnly; SameSite=Lax; Max-Age=14400${secureFlag}`;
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
      "api",
      "admin",
      "login",
      "signup",
      "billing",
      "stripe",
      "assets",
      "static",
      "landing",
      "index",
      "app",
      "www",
      "support",
      "help",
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
        if (env.ADMIN_PASSWORD && timingSafeEqual(bodyPassword, env.ADMIN_PASSWORD)) {
          return true;
        }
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
      const safeNum = (val, def) => {
        const n = Number(val);
        return Number.isFinite(n) ? n : def;
      };
      const safeStr = (val, def = "") =>
        typeof val === "string" ? val : def;
      const safeBool = (val, def) =>
        typeof val === "boolean" ? val : def;

      const shippingRules = Array.isArray(s.shippingRules)
        ? s.shippingRules
            .filter((r) => r && typeof r === "object")
            .map((r, i) => ({
              id: safeStr(r.id, `rule_${i + 1}`),
              label: safeStr(r.label, "Standard Shipping"),
              minSubtotal: Math.max(0, safeNum(r.minSubtotal, 0)),
              maxSubtotal:
                r.maxSubtotal === null || r.maxSubtotal === "" || r.maxSubtotal === undefined
                  ? null
                  : Math.max(0, safeNum(r.maxSubtotal, 0)),
              cost: Math.max(0, safeNum(r.cost, 0)),
            }))
        : [];

      const promoCodes = Array.isArray(s.promoCodes)
        ? s.promoCodes
            .filter((p) => p && typeof p === "object" && safeStr(p.code).trim())
            .map((p) => ({
              code: safeStr(p.code).trim().toUpperCase(),
              type: p.type === "fixed" ? "fixed" : "percent",
              value: Math.max(0, safeNum(p.value, 0)),
              minSubtotal: Math.max(0, safeNum(p.minSubtotal, 0)),
              active: safeBool(p.active, true),
            }))
        : [];

      const games = Array.isArray(s.games)
        ? s.games
            .filter((g) => g && typeof g === "object" && safeStr(g.file).trim())
            .map((g, i) => ({
              id: safeStr(g.id, `game_${i + 1}`),
              title: safeStr(g.title, "Mini Game"),
              icon: safeStr(g.icon, "🎮"),
              file: safeStr(g.file).trim(),
              desc: safeStr(g.desc, ""),
              enabled: safeBool(g.enabled, true),
            }))
        : null;

      return {
        storeName: safeStr(s.storeName, fallbackStoreName),
        tagline: safeStr(s.tagline, "Curated Boutique & Handmade Goods"),
        logoUrl: safeStr(s.logoUrl, ""),
        heroBannerUrl: safeStr(s.heroBannerUrl, ""),
        aboutHeading: safeStr(s.aboutHeading, `Welcome to ${fallbackStoreName}`),
        aboutBio: safeStr(
          s.aboutBio,
          "Welcome to our shop! Browse our latest arrivals and handmade favorites below."
        ),
        contactEmail: safeStr(s.contactEmail, ""),
        shippingCountry: safeStr(s.shippingCountry, "US"),
        shippingRules,
        promoCodes,
        themePreset: safeStr(s.themePreset, "rose"),
        primaryColor: safeStr(s.primaryColor, "#d85a82"),
        secondaryColor: safeStr(s.secondaryColor, "#b76e79"),
        bgGradientStart: safeStr(s.bgGradientStart, "#fdf6f8"),
        bgGradientEnd: safeStr(s.bgGradientEnd, "#f8dce4"),
        cardBgColor: safeStr(s.cardBgColor, "#ffffff"),
        textColor: safeStr(s.textColor, "#3a2e32"),
        fontFamily: safeStr(s.fontFamily, "Poppins"),
        gamesEnabled: safeBool(s.gamesEnabled, true),
        gamesButtonLabel: safeStr(s.gamesButtonLabel, "🎮 Play Mini-Games"),
        gamesModalTitle: safeStr(s.gamesModalTitle, "Arcade & Mini-Games"),
        gamesModalSubtitle: safeStr(s.gamesModalSubtitle, "Take a quick break and play a mini-game!"),
        games,
        printShopTitle: safeStr(s.printShopTitle, fallbackStoreName),
        printFooterNote: safeStr(
          s.printFooterNote,
          "Thank you so much for supporting our small business!"
        ),
        loginGreetingName: safeStr(s.loginGreetingName, fallbackStoreName + "!"),
      };
    }

    function calculateShippingCents(subtotalCents, settings) {
      const rules = Array.isArray(settings?.shippingRules) ? settings.shippingRules : [];
      if (!rules.length) {
        return subtotalCents >= 5000 ? 0 : 795;
      }
      const subtotalDollars = subtotalCents / 100;
      for (const r of rules) {
        const minOk = subtotalDollars >= Number(r.minSubtotal || 0);
        const maxOk =
          r.maxSubtotal === null || r.maxSubtotal === undefined
            ? true
            : subtotalDollars <= Number(r.maxSubtotal);
        if (minOk && maxOk) {
          return Math.round(Math.max(0, Number(r.cost || 0)) * 100);
        }
      }
      const last = rules[rules.length - 1];
      return Math.round(Math.max(0, Number(last?.cost || 0)) * 100);
    }

    function calculatePromoDiscountCents(subtotalCents, promoCodeRaw, settings) {
      if (!promoCodeRaw) return { discountCents: 0, appliedCode: "" };
      const code = String(promoCodeRaw).trim().toUpperCase();
      const promos = Array.isArray(settings?.promoCodes) ? settings.promoCodes : [];
      const match = promos.find((p) => p.active && p.code === code);
      if (!match) return { discountCents: 0, appliedCode: "" };

      const minCents = Math.round(Number(match.minSubtotal || 0) * 100);
      if (subtotalCents < minCents) return { discountCents: 0, appliedCode: "" };

      let discountCents = 0;
      if (match.type === "fixed") {
        discountCents = Math.round(Number(match.value || 0) * 100);
      } else {
        const pct = Math.min(100, Math.max(0, Number(match.value || 0)));
        discountCents = Math.round((subtotalCents * pct) / 100);
      }
      discountCents = Math.min(subtotalCents, Math.max(0, discountCents));
      return { discountCents, appliedCode: code };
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
              id: "sample_1",
              name: "Sample Boutique Item",
              category: "Featured",
              price: 15.00,
              stock: 10,
              image: "",
              desc: "Sample product — edit or delete me anytime in your Store Editor!",
            },
          ],
          approvedReviews: [],
          pendingReviews: [],
          categories: ["Featured"],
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
            redirectUrl: `/s/${slug}#admin`,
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
            await deductStockOnce(env, slug, obj.id, orderItems);
          }
        }

        return new Response(JSON.stringify({ received: true }), { status: 200, headers: jsonHeaders });
      } catch (err) {
        return new Response(`Connect Webhook Error: ${err.message}`, { status: 400 });
      }
    }

    // =========================================================================
    // MULTI-TENANT STORE ROUTING (/s/<slug>...)
    // =========================================================================
    const storeMatch = url.pathname.match(/^\/s\/([a-z0-9-]+)(\/.*)?$/);
    const slug = storeMatch ? storeMatch[1] : null;
    const subPath = storeMatch ? storeMatch[2] || "/" : null;

    if (slug && subPath.startsWith("/api/")) {
      // 1. PUBLIC STOREFRONT DATA (GET /s/<slug>/api/data)
      if (subPath === "/api/data" && request.method === "GET") {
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

        return new Response(
          JSON.stringify({
            storeMeta: {
              slug: meta.slug,
              storeName: meta.storeName,
              planActive,
              stripeReady: Boolean(meta.stripeAccountId),
            },
            products: planActive ? parsed.products || [] : [],
            approvedReviews: planActive ? parsed.approvedReviews || [] : [],
            categories: planActive ? parsed.categories || [] : [],
            shopSettings,
          }),
          { headers: jsonHeaders }
        );
      }

      // 2. ADMIN LOGIN (POST /s/<slug>/api/admin/login or /s/<slug>/api/login)
      if ((subPath === "/api/admin/login" || subPath === "/api/login") && request.method === "POST") {
        const meta = await loadStoreMeta(slug);
        if (!meta) {
          return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
        }
        const body = await request.json().catch(() => ({}));
        const attempt = String(body.password || "");
        const ok =
          (env.ADMIN_PASSWORD && timingSafeEqual(attempt, env.ADMIN_PASSWORD)) ||
          (await verifyPassword(attempt, meta.passwordHash));
        if (!ok) {
          return new Response(JSON.stringify({ error: "Incorrect store password." }), { status: 401, headers: jsonHeaders });
        }
        const headers = new Headers(jsonHeaders);
        if (env.SESSION_SECRET) {
          const expMs = Date.now() + 4 * 3600 * 1000;
          const token = await signSessionToken(slug, expMs, env.SESSION_SECRET);
          headers.append("Set-Cookie", buildSessionCookie(slug, token, url.protocol === "https:"));
        }
        return new Response(JSON.stringify({ success: true }), { headers });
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

        if (meta.stripeAccountId && !meta.stripeChargesEnabled && env.STRIPE_SECRET_KEY) {
          try {
            const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
            const acctCheck = await fetch(
              `https://${stripeHost}/v2/core/accounts/${encodeURIComponent(meta.stripeAccountId)}?include[]=configuration.merchant`,
              {
                headers: {
                  "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                  "Stripe-Version": "2026-11-18.endive",
                },
              }
            );
            if (acctCheck.ok) {
              const acctData = await acctCheck.json();
              const cardStatus = acctData.configuration?.merchant?.capabilities?.card_payments?.status;
              if (cardStatus === "active") {
                meta.stripeChargesEnabled = true;
                await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
              }
            }
          } catch (e) {}
        }

        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };
        data.shopSettings = normalizeShopSettings(data.shopSettings, meta.storeName);

                const daysLeft = meta.trialEndsAt
          ? Math.max(0, Math.ceil((new Date(meta.trialEndsAt).getTime() - Date.now()) / 86400000))
          : 0;

        return new Response(
          JSON.stringify({
            ...data,
            billing: {
              planStatus: meta.planStatus,
              planActive: isStorePlanActive(meta),
              trialEndsAt: meta.trialEndsAt,
              daysLeft,
              stripeAccountId: meta.stripeAccountId,
              stripeChargesEnabled: meta.stripeChargesEnabled,
            },
          }),
          { headers: jsonHeaders }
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
            JSON.stringify({ error: "Your 14-day trial has ended. Subscribe ($30/mo) to publish updates." }),
            { status: 402, headers: jsonHeaders }
          );
        }

        const normalizedSettings = normalizeShopSettings(body.shopSettings, meta.storeName);
        if (normalizedSettings.storeName !== meta.storeName) {
          meta.storeName = normalizedSettings.storeName;
          await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        }

        const newData = {
          products: Array.isArray(body.products) ? body.products : [],
          approvedReviews: Array.isArray(body.approvedReviews) ? body.approvedReviews : [],
          pendingReviews: Array.isArray(body.pendingReviews) ? body.pendingReviews : [],
          categories: Array.isArray(body.categories) ? body.categories : [],
          shopSettings: normalizedSettings,
        };
        await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(newData));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

      // 5. ADMIN ORDERS (POST /s/<slug>/api/admin/orders)
      if (subPath === "/api/admin/orders" && request.method === "POST") {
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
          if (!meta.stripeAccountId) {
            return new Response(JSON.stringify({ orders: [] }), { headers: jsonHeaders });
          }

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const listRes = await fetch(
            `https://${stripeHost}/v1/checkout/sessions?limit=30&expand[]=data.line_items`,
            {
              headers: {
                "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                "Stripe-Account": meta.stripeAccountId,
              },
            }
          );
          const listData = await listRes.json();
          if (!listRes.ok) {
            return new Response(
              JSON.stringify({ error: listData.error?.message || "Stripe error." }),
              { status: 400, headers: jsonHeaders }
            );
          }

          const orders = (listData.data || [])
            .filter((s) => s.payment_status === "paid")
            .map((s) => {
              const items = (s.line_items?.data || [])
                .filter((li) => !li.description.toLowerCase().includes("shipping"))
                .map((li) => ({ name: li.description, qty: li.quantity }));
              const shipping = s.collected_information?.shipping_details || s.shipping_details || {};
              const addr = shipping.address || s.customer_details?.address || {};
              return {
                id: s.id,
                date: new Date(s.created * 1000).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                }),
                customerName: shipping.name || s.customer_details?.name || "Customer",
                customerEmail: s.customer_details?.email || "",
                addressLine1: addr.line1 || "",
                addressLine2: addr.line2 || "",
                city: addr.city || "",
                state: addr.state || "",
                postalCode: addr.postal_code || "",
                country: addr.country || "",
                amountTotal: (s.amount_total || 0) / 100,
                items,
              };
            });

          return new Response(JSON.stringify({ orders }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }

      // 6. SUBMIT REVIEW (POST /s/<slug>/api/reviews/submit)
      if (subPath === "/api/reviews/submit" && request.method === "POST") {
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

          const cleanText = String(body.text || "").replace(/<[^>]*>?/gm, "").trim().slice(0, 600);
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
            rating: Math.min(5, Math.max(1, parseInt(body.rating, 10) || 5)),
            text: cleanText,
            image: typeof body.image === "string" && body.image.startsWith("data:image/") ? body.image : "",
            date: new Date().toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            }),
          };

          data.pendingReviews.unshift(newReview);
          await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(data));
          await env.SHOP_DATA.put(rateKey, "1", { expirationTtl: 300 });

          return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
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
          params.append("success_url", `${url.origin}/s/${slug}?subscribed=true#admin`);
          params.append("cancel_url", `${url.origin}/s/${slug}#admin`);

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

      // 9. STOREFRONT CUSTOMER CHECKOUT (POST /s/<slug>/api/checkout)
      if (subPath === "/api/checkout" && request.method === "POST") {
        try {
          const meta = await loadStoreMeta(slug);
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

          const { items, promoCode } = await request.json();
          if (!items || !Array.isArray(items) || items.length === 0) {
            return new Response(JSON.stringify({ error: "Your basket is empty." }), {
              status: 400,
              headers: jsonHeaders,
            });
          }

          const rawData = await env.SHOP_DATA.get(`store:${slug}:data`);
          const storeData = rawData ? JSON.parse(rawData) : {};
          const products = Array.isArray(storeData.products) ? storeData.products : [];
          const settings = normalizeShopSettings(storeData.shopSettings, meta.storeName);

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
            const qty = Math.max(1, Math.floor(Number(reqItem.qty) || 1));
            const availableStock = Number(dbProd.stock) || 0;
            if (qty > availableStock) {
              return new Response(
                JSON.stringify({ error: `Only ${availableStock} left in stock for "${dbProd.name}".` }),
                { status: 400, headers: jsonHeaders }
              );
            }
            const unitAmountCents = Math.round(Math.max(0.5, Number(dbProd.price) || 0) * 100);
            subtotalCents += unitAmountCents * qty;
            validatedItems.push({
              id: String(dbProd.id),
              name: dbProd.name,
              qty,
              unitAmountCents,
              image: dbProd.image && dbProd.image.startsWith("http") ? dbProd.image : "",
            });
          }

          const { discountCents, appliedCode } = calculatePromoDiscountCents(
            subtotalCents,
            promoCode,
            settings
          );
          const discountedSubtotalCents = Math.max(0, subtotalCents - discountCents);
          const shippingCents = calculateShippingCents(discountedSubtotalCents, settings);

          const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
          const params = new URLSearchParams();
          params.append("mode", "payment");
          params.append("shipping_address_collection[allowed_countries][0]", settings.shippingCountry || "US");

          validatedItems.forEach((item, index) => {
            params.append(`line_items[${index}][price_data][currency]`, "usd");
            params.append(`line_items[${index}][price_data][product_data][name]`, item.name);
            if (item.image) {
              params.append(`line_items[${index}][price_data][product_data][images][0]`, item.image);
            }
            params.append(`line_items[${index}][price_data][unit_amount]`, String(item.unitAmountCents));
            params.append(`line_items[${index}][quantity]`, String(item.qty));
          });

          const shipIndex = validatedItems.length;
          params.append(`line_items[${shipIndex}][price_data][currency]`, "usd");
          params.append(
            `line_items[${shipIndex}][price_data][product_data][name]`,
            shippingCents === 0 ? "Free Standard Shipping" : "Standard Shipping & Handling"
          );
          params.append(`line_items[${shipIndex}][price_data][unit_amount]`, String(shippingCents));
          params.append(`line_items[${shipIndex}][quantity]`, "1");

          if (discountCents > 0) {
            const couponParams = new URLSearchParams();
            couponParams.append("amount_off", String(discountCents));
            couponParams.append("currency", "usd");
            couponParams.append("duration", "once");
            couponParams.append("name", `Promo ${appliedCode}`);

            const couponRes = await fetch(`https://${stripeHost}/v1/coupons`, {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
                "Content-Type": "application/x-www-form-urlencoded",
                "Stripe-Account": meta.stripeAccountId,
              },
              body: couponParams.toString(),
            });
            if (couponRes.ok) {
              const coupon = await couponRes.json();
              params.append("discounts[0][coupon]", coupon.id);
            }
          }

          params.append(
            "metadata[order_items]",
            JSON.stringify(validatedItems.map((i) => ({ id: i.id, qty: i.qty })))
          );
          params.append("metadata[store_slug]", slug);
          params.append(
            "success_url",
            `${url.origin}/s/${slug}?success=true&session_id={CHECKOUT_SESSION_ID}`
          );
          params.append("cancel_url", `${url.origin}/s/${slug}?canceled=true`);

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

      // 10. CONFIRM ORDER STOCK DEDUCTION (POST /s/<slug>/api/confirm-order)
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
            return new Response(JSON.stringify({ ok: true, alreadyProcessed: true }), { headers: jsonHeaders });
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
            await deductStockOnce(env, slug, sessionId, orderItems);
            return new Response(JSON.stringify({ ok: true, updated: true }), { headers: jsonHeaders });
          }

          return new Response(JSON.stringify({ ok: false }), { headers: jsonHeaders });
        } catch (err) {
          return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
        }
      }
    }

    // =========================================================================
    // F. YOUTUBE PLAYLIST PROXY (GET /api/youtube-playlist)
    // =========================================================================
    if (url.pathname === "/api/youtube-playlist" && request.method === "GET") {
      try {
        const listId = url.searchParams.get("list");
        if (!listId) {
          return new Response(JSON.stringify({ error: "Missing playlist ID" }), {
            status: 400,
            headers: jsonHeaders,
          });
        }
        if (!env.YOUTUBE_API_KEY) {
          return new Response(JSON.stringify({ error: "YouTube API key not configured" }), {
            status: 500,
            headers: jsonHeaders,
          });
        }

        const ytUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(listId)}&key=${env.YOUTUBE_API_KEY}`;
        const ytRes = await fetch(ytUrl);
        const ytData = await ytRes.json();

        if (!ytRes.ok) {
          return new Response(
            JSON.stringify({ error: ytData.error?.message || "YouTube API error" }),
            { status: 400, headers: jsonHeaders }
          );
        }

        const items = (ytData.items || [])
          .filter((item) => item.snippet?.resourceId?.videoId && item.snippet?.title !== "Private video")
          .map((item) => ({
            videoId: item.snippet.resourceId.videoId,
            title: item.snippet.title,
          }));

        return new Response(JSON.stringify({ items }), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=1800",
          },
        });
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

// Shared helper to deduct stock exactly once per checkout session
async function deductStockOnce(env, slug, sessionId, orderItems) {
  const lockKey = `processed_order:${slug}:${sessionId}`;
  const existing = await env.SHOP_DATA.get(lockKey);
  if (existing) return;

  await env.SHOP_DATA.put(lockKey, "1", { expirationTtl: 2592000 });

  const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
  if (!raw) return;

  const data = JSON.parse(raw);
  if (Array.isArray(data.products)) {
    for (const ordered of orderItems) {
      const prod = data.products.find((p) => String(p.id) === String(ordered.id));
      if (prod && typeof prod.stock === "number") {
        prod.stock = Math.max(0, prod.stock - Number(ordered.qty || 1));
      }
    }
    await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(data));
  }
}
