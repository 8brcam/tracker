export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const jsonHeaders = { "Content-Type": "application/json", ...corsHeaders };

    // =========================================================================
    // HELPER FUNCTIONS
    // =========================================================================
    function generateId() {
      return Date.now().toString(36) + Math.random().toString(36).substring(2, 7);
    }

    function sanitizeSlug(raw) {
      return String(raw || "")
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
    }

    const RESERVED_SLUGS = new Set([
      "api", "admin", "s", "static", "assets", "landing", "login", "signup",
      "billing", "webhook", "stripe", "health", "favicon", "robots", "sitemap",
    ]);

    function isValidSlug(slug) {
      return slug.length >= 3 && slug.length <= 40 && !RESERVED_SLUGS.has(slug);
    }

    function normalizeShopSettings(rawSettings, fallbackStoreName = "Boutique Shop") {
      const s = rawSettings && typeof rawSettings === "object" ? rawSettings : {};
      return {
        storeName: typeof s.storeName === "string" && s.storeName.trim() ? s.storeName.trim() : fallbackStoreName,
        tagline: typeof s.tagline === "string" ? s.tagline : "Handcrafted treasures & unique finds",
        logoUrl: typeof s.logoUrl === "string" ? s.logoUrl : "",
        heroBannerUrl: typeof s.heroBannerUrl === "string" ? s.heroBannerUrl : "",
        welcomeTitle: typeof s.welcomeTitle === "string" ? s.welcomeTitle : "Welcome to Our Boutique!",
        welcomeSubtitle: typeof s.welcomeSubtitle === "string" ? s.welcomeSubtitle : "Explore our curated collection made with love.",
        announcementText: typeof s.announcementText === "string" ? s.announcementText : "",
        announcementEnabled: Boolean(s.announcementEnabled),
        primaryColor: typeof s.primaryColor === "string" && /^#[0-9a-fA-F]{6}$/.test(s.primaryColor) ? s.primaryColor : "#d85a82",
        secondaryColor: typeof s.secondaryColor === "string" && /^#[0-9a-fA-F]{6}$/.test(s.secondaryColor) ? s.secondaryColor : "#b76e79",
        backgroundColor: typeof s.backgroundColor === "string" && /^#[0-9a-fA-F]{6}$/.test(s.backgroundColor) ? s.backgroundColor : "#fdf6f8",
        shippingFlatRateCents: Number.isFinite(Number(s.shippingFlatRateCents)) && Number(s.shippingFlatRateCents) >= 0 ? Math.round(Number(s.shippingFlatRateCents)) : 500,
        freeShippingThresholdCents: Number.isFinite(Number(s.freeShippingThresholdCents)) && Number(s.freeShippingThresholdCents) >= 0 ? Math.round(Number(s.freeShippingThresholdCents)) : 5000,
        shippingCountry: typeof s.shippingCountry === "string" && /^[A-Z]{2}$/.test(s.shippingCountry.toUpperCase()) ? s.shippingCountry.toUpperCase() : "US",
        contactEmail: typeof s.contactEmail === "string" ? s.contactEmail : "",
        instagramHandle: typeof s.instagramHandle === "string" ? s.instagramHandle : "",
        tiktokHandle: typeof s.tiktokHandle === "string" ? s.tiktokHandle : "",
        footerNote: typeof s.footerNote === "string" ? s.footerNote : "Thank you for supporting our small business!",
        arcadeEnabled: s.arcadeEnabled !== false,
        printShopTitle: typeof s.printShopTitle === "string" && s.printShopTitle.trim() ? s.printShopTitle.trim() : fallbackStoreName,
        loginGreetingName: typeof s.loginGreetingName === "string" ? s.loginGreetingName : fallbackStoreName + "!",
      };
    }

    async function hashPassword(password, saltHex) {
      const enc = new TextEncoder();
      const salt = saltHex
        ? new Uint8Array(saltHex.match(/.{1,2}/g).map((b) => parseInt(b, 16)))
        : crypto.getRandomValues(new Uint8Array(16));
      const actualSaltHex = Array.from(salt).map((b) => b.toString(16).padStart(2, "0")).join("");
      const data = new Uint8Array(salt.length + enc.encode(password).length);
      data.set(salt);
      data.set(enc.encode(password), salt.length);
      const digest = await crypto.subtle.digest("SHA-256", data);
      const hashHex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
      return `${actualSaltHex}:${hashHex}`;
    }

    async function verifyPassword(password, storedHash) {
      if (!storedHash || !storedHash.includes(":")) return false;
      const [saltHex] = storedHash.split(":");
      const computed = await hashPassword(password, saltHex);
      if (computed.length !== storedHash.length) return false;
      let diff = 0;
      for (let i = 0; i < computed.length; i++) {
        diff |= computed.charCodeAt(i) ^ storedHash.charCodeAt(i);
      }
      return diff === 0;
    }

    function getSessionSecret(env) {
      return env.SESSION_SECRET || env.STRIPE_SECRET_KEY || "fallback-session-secret-change-me";
    }

    async function signSessionToken(slug, env) {
      const exp = Date.now() + 4 * 60 * 60 * 1000; // 4 hours
      const payload = `${slug}.${exp}`;
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        enc.encode(getSessionSecret(env)),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
      const sigHex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      return `${payload}.${sigHex}`;
    }

    async function verifySessionToken(token, expectedSlug, env) {
      if (!token) return false;
      const parts = token.split(".");
      if (parts.length !== 3) return false;
      const [slug, expStr, sigHex] = parts;
      if (slug !== expectedSlug) return false;
      const exp = Number(expStr);
      if (!Number.isFinite(exp) || Date.now() > exp) return false;

      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        enc.encode(getSessionSecret(env)),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`${slug}.${expStr}`));
      const expectedHex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      if (sigHex.length !== expectedHex.length) return false;
      let diff = 0;
      for (let i = 0; i < sigHex.length; i++) {
        diff |= sigHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
      }
      return diff === 0;
    }

    function getCookie(request, name) {
      const cookieHeader = request.headers.get("Cookie") || "";
      const cookies = cookieHeader.split(";").map((c) => c.trim());
      for (const c of cookies) {
        if (c.startsWith(name + "=")) {
          return decodeURIComponent(c.substring(name.length + 1));
        }
      }
      return null;
    }

    function buildSessionCookie(slug, token) {
      return `bd_session_${slug}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=14400`;
    }

    async function isStoreAdminAuthorized(request, env, slug, meta, bodyPassword) {
      const cookieToken = getCookie(request, `bd_session_${slug}`);
      if (cookieToken && (await verifySessionToken(cookieToken, slug, env))) {
        return true;
      }
      if (bodyPassword && meta && (await verifyPassword(bodyPassword, meta.passwordHash))) {
        return true;
      }
      return false;
    }

    function isStorePlanActive(meta) {
      if (!meta) return false;
      if (meta.planStatus === "active") return true;
      if (meta.planStatus === "trialing" && meta.trialEndsAt) {
        return Date.now() < new Date(meta.trialEndsAt).getTime();
      }
      return false;
    }

    function getTrialDaysRemaining(meta) {
      if (!meta || meta.planStatus !== "trialing" || !meta.trialEndsAt) return 0;
      const msLeft = new Date(meta.trialEndsAt).getTime() - Date.now();
      return Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));
    }

    async function verifyStripeSignature(rawBody, sigHeader, secret) {
      if (!sigHeader || !secret) return false;
      const parts = {};
      for (const item of sigHeader.split(",")) {
        const [k, v] = item.split("=");
        if (k && v) parts[k.trim()] = v.trim();
      }
      const timestamp = parts.t;
      const v1 = parts.v1;
      if (!timestamp || !v1) return false;
      const ageSeconds = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
      if (!Number.isFinite(ageSeconds) || ageSeconds > 300) return false;

      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        enc.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const signedPayload = `${timestamp}.${rawBody}`;
      const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(signedPayload));
      const expectedHex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      if (v1.length !== expectedHex.length) return false;
      let diff = 0;
      for (let i = 0; i < v1.length; i++) {
        diff |= v1.charCodeAt(i) ^ expectedHex.charCodeAt(i);
      }
      return diff === 0;
    }

    async function deductStockOnce(slug, eventId, itemsMeta, customerDetails, sessionAmountTotal, sessionId) {
      if (!eventId) return;
      const replayKey = `stripe_evt:${eventId}`;
      const alreadyProcessed = await env.SHOP_DATA.get(replayKey);
      if (alreadyProcessed) return;

      const dataKey = `store:${slug}:data`;
      const raw = await env.SHOP_DATA.get(dataKey);
      if (!raw) return;

      const data = JSON.parse(raw);
      if (!Array.isArray(data.products)) data.products = [];

      let changed = false;
      for (const item of itemsMeta) {
        const prod = data.products.find((p) => p.id === item.id);
        if (prod && typeof prod.stock === "number") {
          prod.stock = Math.max(0, prod.stock - Number(item.qty || 1));
          changed = true;
        }
      }

      if (!Array.isArray(data.orders)) data.orders = [];
      data.orders.unshift({
        id: sessionId || eventId,
        createdAt: new Date().toISOString(),
        customerName: customerDetails?.name || "Customer",
        customerEmail: customerDetails?.email || "",
        shippingAddress: customerDetails?.address || null,
        amountTotalCents: sessionAmountTotal || 0,
        items: itemsMeta,
        status: "paid",
      });
      if (data.orders.length > 200) {
        data.orders = data.orders.slice(0, 200);
      }
      changed = true;

      if (changed) {
        await env.SHOP_DATA.put(dataKey, JSON.stringify(data));
      }
      await env.SHOP_DATA.put(replayKey, "1", { expirationTtl: 60 * 60 * 24 * 7 });
    }

    // =========================================================================
    // A. SAAS PLATFORM SIGNUP (POST /api/signup)
    // =========================================================================
    if (url.pathname === "/api/signup" && request.method === "POST") {
      try {
        const body = await request.json();
        const storeName = String(body.storeName || "").trim();
        const slug = sanitizeSlug(body.slug || storeName);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const rawCountry = String(body.country || "US").trim().toUpperCase();
        const country = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "US";

        if (!storeName || storeName.length > 80) {
          return new Response(JSON.stringify({ error: "Please enter a valid store name (1-80 characters)." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }
        if (!isValidSlug(slug)) {
          return new Response(JSON.stringify({ error: "Store URL slug must be 3-40 letters/numbers and not a reserved word." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }
        if (!email || !email.includes("@")) {
          return new Response(JSON.stringify({ error: "Please enter a valid email address." }), {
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

        const existingMeta = await env.SHOP_DATA.get(`store:${slug}:meta`);
        if (existingMeta) {
          return new Response(JSON.stringify({ error: "That store link is already taken. Please choose another." }), {
            status: 409,
            headers: jsonHeaders,
          });
        }

        const passwordHash = await hashPassword(password);
        const trialDays = 14;
        const trialEndsAt = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString();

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
              id: generateId(),
              name: "Sample Boutique Item",
              price: 25.00,
              stock: 10,
              category: "Featured",
              description: "Edit or replace this sample item inside your #admin store editor!",
              image: "",
              images: [],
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
          orders: [],
        };

        await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(initialData));

        const sessionToken = await signSessionToken(slug, env);
        return new Response(
          JSON.stringify({
            success: true,
            slug,
            redirectUrl: `/s/${slug}#admin`,
          }),
          {
            headers: {
              ...jsonHeaders,
              "Set-Cookie": buildSessionCookie(slug, sessionToken),
            },
          }
        );
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // B. SAAS BILLING WEBHOOK (POST /api/billing-webhook)
    // =========================================================================
    if (url.pathname === "/api/billing-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sigHeader = request.headers.get("stripe-signature");
        const isValid = await verifyStripeSignature(rawBody, sigHeader, env.STRIPE_WEBHOOK_SECRET);
        if (!isValid) {
          return new Response(JSON.stringify({ error: "Invalid webhook signature" }), { status: 400, headers: jsonHeaders });
        }

        const event = JSON.parse(rawBody);
        const obj = event.data?.object || {};

        if (event.type === "checkout.session.completed") {
          const slug = obj.metadata?.store_slug;
          if (slug) {
            const rawMeta = await env.SHOP_DATA.get(`store:${slug}:meta`);
            if (rawMeta) {
              const meta = JSON.parse(rawMeta);
              meta.planStatus = "active";
              if (obj.customer) meta.stripeCustomerId = obj.customer;
              if (obj.subscription) meta.stripeSubscriptionId = obj.subscription;
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
              if (obj.customer) {
                await env.SHOP_DATA.put(`stripe_cust:${obj.customer}`, slug);
              }
            }
          }
        } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
          const customerId = obj.customer;
          let slug = obj.metadata?.store_slug;
          if (!slug && customerId) {
            slug = await env.SHOP_DATA.get(`stripe_cust:${customerId}`);
          }
          if (slug) {
            const rawMeta = await env.SHOP_DATA.get(`store:${slug}:meta`);
            if (rawMeta) {
              const meta = JSON.parse(rawMeta);
              const subStatus = obj.status;
              if (event.type === "customer.subscription.deleted" || subStatus === "canceled" || subStatus === "unpaid") {
                meta.planStatus = "canceled";
              } else if (subStatus === "active" || subStatus === "trialing") {
                meta.planStatus = "active";
              } else if (subStatus === "past_due") {
                meta.planStatus = "past_due";
              }
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
            }
          }
        }

        return new Response(JSON.stringify({ received: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // C. STOREFRONT STRIPE CONNECT WEBHOOK (POST /api/stripe-webhook)
    // =========================================================================
    if (url.pathname === "/api/stripe-webhook" && request.method === "POST") {
      try {
        const rawBody = await request.text();
        const sigHeader = request.headers.get("stripe-signature");
        const connectSecret = env.STRIPE_CONNECT_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET;
        const isValid = await verifyStripeSignature(rawBody, sigHeader, connectSecret);
        if (!isValid) {
          return new Response(JSON.stringify({ error: "Invalid webhook signature" }), { status: 400, headers: jsonHeaders });
        }

        const event = JSON.parse(rawBody);
        const obj = event.data?.object || {};

        if (event.type === "checkout.session.completed") {
          const slug = obj.metadata?.store_slug;
          if (slug && obj.metadata?.items) {
            let itemsMeta = [];
            try {
              itemsMeta = JSON.parse(obj.metadata.items);
            } catch {}
            await deductStockOnce(
              slug,
              event.id,
              itemsMeta,
              obj.customer_details || {},
              obj.amount_total || 0,
              obj.id
            );
          }
        } else if (event.type === "account.updated") {
          const acctId = obj.id;
          const slug = obj.metadata?.store_slug;
          if (slug && acctId) {
            const rawMeta = await env.SHOP_DATA.get(`store:${slug}:meta`);
            if (rawMeta) {
              const meta = JSON.parse(rawMeta);
              meta.stripeAccountId = acctId;
              meta.stripeChargesEnabled = Boolean(obj.charges_enabled);
              await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
            }
          }
        }

        return new Response(JSON.stringify({ received: true }), { headers: jsonHeaders });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: jsonHeaders });
      }
    }

    // =========================================================================
    // TENANT ROUTE RESOLUTION: /s/<slug> AND /s/<slug>/api/...
    // =========================================================================
    const storeMatch = url.pathname.match(/^\/s\/([a-z0-9-]+)(\/.*)?$/);
    const slug = storeMatch ? storeMatch[1] : null;
    const subPath = storeMatch ? (storeMatch[2] || "/") : null;

    async function loadStoreMeta(targetSlug) {
      const raw = await env.SHOP_DATA.get(`store:${targetSlug}:meta`);
      return raw ? JSON.parse(raw) : null;
    }

    // =========================================================================
    // D. STRIPE CONNECT EXPRESS ONBOARDING (POST /s/<slug>/api/stripe/connect)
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
    // E. SAAS $30/MO SUBSCRIPTION CHECKOUT (POST /s/<slug>/api/subscribe)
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
          return new Response(JSON.stringify({ error: "Subscription price ID not configured on server." }), {
            status: 500,
            headers: jsonHeaders,
          });
        }

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const params = new URLSearchParams();
        params.append("mode", "subscription");
        params.append("line_items[0][price]", env.STRIPE_PRICE_ID_30MO);
        params.append("line_items[0][quantity]", "1");
        params.append("success_url", `${url.origin}/s/${slug}?subscribed=true#admin`);
        params.append("cancel_url", `${url.origin}/s/${slug}#admin`);
        params.append("metadata[store_slug]", slug);
        params.append("subscription_data[metadata][store_slug]", slug);
        if (meta.stripeCustomerId) {
          params.append("customer", meta.stripeCustomerId);
        } else if (meta.ownerEmail) {
          params.append("customer_email", meta.ownerEmail);
        }

        const sessionRes = await fetch(`https://${stripeHost}/v1/checkout/sessions`, {
          method: "POST",
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        });
        const session = await sessionRes.json();
        if (!sessionRes.ok) {
          return new Response(JSON.stringify({ error: session.error?.message || "Could not start subscription." }), {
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
    // F. TENANT STOREFRONT & ADMIN APIs (/s/<slug>/api/...)
    // =========================================================================
    if (slug && subPath && subPath.startsWith("/api/")) {
      const meta = await loadStoreMeta(slug);
      if (!meta) {
        return new Response(JSON.stringify({ error: "Store not found." }), { status: 404, headers: jsonHeaders });
      }

      // 1. PUBLIC STORE DATA (GET /s/<slug>/api/data)
      if (subPath === "/api/data" && request.method === "GET") {
        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };
        const shopSettings = normalizeShopSettings(data.shopSettings, meta.storeName);

        return new Response(
          JSON.stringify({
            slug,
            storeName: meta.storeName,
            planActive: isStorePlanActive(meta),
            stripeConnected: Boolean(meta.stripeAccountId),
            products: data.products || [],
            approvedReviews: data.approvedReviews || [],
            categories: data.categories || [],
            shopSettings,
          }),
          { headers: jsonHeaders }
        );
      }

      // 2. ADMIN LOGIN (POST /s/<slug>/api/login)
      if (subPath === "/api/login" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const valid = await verifyPassword(String(body.password || ""), meta.passwordHash);
        if (!valid) {
          return new Response(JSON.stringify({ error: "Invalid password" }), { status: 401, headers: jsonHeaders });
        }
        const token = await signSessionToken(slug, env);
        return new Response(JSON.stringify({ success: true }), {
          headers: {
            ...jsonHeaders,
            "Set-Cookie": buildSessionCookie(slug, token),
          },
        });
      }

      // 3. ADMIN LOAD (POST /s/<slug>/api/admin/load)
      if (subPath === "/api/admin/load" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
        }

        if (meta.stripeAccountId && !meta.stripeChargesEnabled && env.STRIPE_SECRET_KEY) {
          try {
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
          } catch {}
        }

        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [], categories: [] };
        const shopSettings = normalizeShopSettings(data.shopSettings, meta.storeName);

        const token = await signSessionToken(slug, env);
        return new Response(
          JSON.stringify({
            slug,
            storeName: meta.storeName,
            ownerEmail: meta.ownerEmail,
            planStatus: meta.planStatus,
            planActive: isStorePlanActive(meta),
            trialDaysRemaining: getTrialDaysRemaining(meta),
            trialEndsAt: meta.trialEndsAt || null,
            stripeAccountId: meta.stripeAccountId || "",
            stripeChargesEnabled: Boolean(meta.stripeChargesEnabled),
            products: data.products || [],
            approvedReviews: data.approvedReviews || [],
            pendingReviews: data.pendingReviews || [],
            categories: data.categories || [],
            orders: data.orders || [],
            shopSettings,
          }),
          {
            headers: {
              ...jsonHeaders,
              "Set-Cookie": buildSessionCookie(slug, token),
            },
          }
        );
      }

      // 4. ADMIN SAVE (POST /s/<slug>/api/save)
      if (subPath === "/api/save" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const authorized = await isStoreAdminAuthorized(request, env, slug, meta, body.password);
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: jsonHeaders });
        }

        if (!isStorePlanActive(meta)) {
          return new Response(
            JSON.stringify({ error: "Your 14-day trial has ended. Please subscribe ($30/mo) to continue publishing updates." }),
            { status: 402, headers: jsonHeaders }
          );
        }

        const existingRaw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const existingData = existingRaw ? JSON.parse(existingRaw) : {};

        const cleanSettings = normalizeShopSettings(body.shopSettings, meta.storeName);
        if (cleanSettings.storeName && cleanSettings.storeName !== meta.storeName) {
          meta.storeName = cleanSettings.storeName;
          await env.SHOP_DATA.put(`store:${slug}:meta`, JSON.stringify(meta));
        }

        const updatedData = {
          products: Array.isArray(body.products) ? body.products : [],
          approvedReviews: Array.isArray(body.approvedReviews) ? body.approvedReviews : [],
          pendingReviews: Array.isArray(body.pendingReviews) ? body.pendingReviews : [],
          categories: Array.isArray(body.categories) ? body.categories : [],
          shopSettings: cleanSettings,
          orders: Array.isArray(existingData.orders) ? existingData.orders : [],
        };

        await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(updatedData));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

      // 5. CUSTOMER REVIEW SUBMISSION (POST /s/<slug>/api/review)
      if (subPath === "/api/review" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const token = body["cf-turnstile-response"];
        if (!token) {
          return new Response(JSON.stringify({ error: "Security verification required" }), { status: 400, headers: jsonHeaders });
        }

        const ip = request.headers.get("CF-Connecting-IP") || "";
        const formData = new FormData();
        formData.append("secret", env.TURNSTILE_SECRET_KEY || "");
        formData.append("response", token);
        formData.append("remoteip", ip);

        const tsRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          body: formData,
        });
        const tsOutcome = await tsRes.json();
        if (!tsOutcome.success) {
          return new Response(JSON.stringify({ error: "Spam check failed. Please refresh and try again." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const data = raw ? JSON.parse(raw) : { products: [], approvedReviews: [], pendingReviews: [] };
        if (!Array.isArray(data.pendingReviews)) data.pendingReviews = [];

        data.pendingReviews.unshift({
          id: generateId(),
          name: String(body.name || "Customer").slice(0, 50),
          rating: Math.min(5, Math.max(1, Number(body.rating) || 5)),
          text: String(body.text || "").slice(0, 500),
          photo: body.photo ? String(body.photo) : null,
          date: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        });

        await env.SHOP_DATA.put(`store:${slug}:data`, JSON.stringify(data));
        return new Response(JSON.stringify({ success: true }), { headers: jsonHeaders });
      }

      // 6. CUSTOMER STRIPE CHECKOUT (POST /s/<slug>/api/checkout)
      if (subPath === "/api/checkout" && request.method === "POST") {
        if (!isStorePlanActive(meta)) {
          return new Response(JSON.stringify({ error: "This boutique is currently paused." }), {
            status: 402,
            headers: jsonHeaders,
          });
        }

        if (!meta.stripeAccountId) {
          return new Response(
            JSON.stringify({ error: "This shop owner has not connected their Stripe payout account yet." }),
            { status: 400, headers: jsonHeaders }
          );
        }

        const body = await request.json().catch(() => ({}));
        const cartItems = Array.isArray(body.items) ? body.items : [];
        if (cartItems.length === 0) {
          return new Response(JSON.stringify({ error: "Your basket is empty." }), { status: 400, headers: jsonHeaders });
        }

        const raw = await env.SHOP_DATA.get(`store:${slug}:data`);
        const data = raw ? JSON.parse(raw) : { products: [] };
        const products = data.products || [];
        const shopSettings = normalizeShopSettings(data.shopSettings, meta.storeName);

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const params = new URLSearchParams();
        params.append("mode", "payment");
        params.append("shipping_address_collection[allowed_countries][0]", shopSettings.shippingCountry || "US");
        params.append("success_url", `${url.origin}/s/${slug}?checkout=success&session_id={CHECKOUT_SESSION_ID}`);
        params.append("cancel_url", `${url.origin}/s/${slug}?checkout=cancel`);

        let subtotalCents = 0;
        const itemsMeta = [];

        for (let i = 0; i < cartItems.length; i++) {
          const item = cartItems[i];
          const qty = Math.max(1, Math.min(99, parseInt(item.qty, 10) || 1));
          const liveProduct = products.find((p) => p.id === item.id);
          if (!liveProduct) {
            return new Response(JSON.stringify({ error: `Item "${item.name}" is no longer available.` }), {
              status: 400,
              headers: jsonHeaders,
            });
          }
          if (typeof liveProduct.stock === "number" && liveProduct.stock < qty) {
            return new Response(JSON.stringify({ error: `Only ${liveProduct.stock} of "${liveProduct.name}" left in stock.` }), {
              status: 400,
              headers: jsonHeaders,
            });
          }

          const unitAmount = Math.round(Number(liveProduct.price) * 100);
          if (!Number.isFinite(unitAmount) || unitAmount < 50) {
            return new Response(JSON.stringify({ error: `Invalid price for "${liveProduct.name}".` }), {
              status: 400,
              headers: jsonHeaders,
            });
          }

          subtotalCents += unitAmount * qty;
          itemsMeta.push({ id: liveProduct.id, name: liveProduct.name, qty, unitAmount });

          params.append(`line_items[${i}][price_data][currency]`, "usd");
          params.append(`line_items[${i}][price_data][product_data][name]`, liveProduct.name);
          if (liveProduct.image && liveProduct.image.startsWith("https://")) {
            params.append(`line_items[${i}][price_data][product_data][images][0]`, liveProduct.image);
          }
          params.append(`line_items[${i}][price_data][unit_amount]`, String(unitAmount));
          params.append(`line_items[${i}][quantity]`, String(qty));
        }

        const shippingCents =
          subtotalCents >= shopSettings.freeShippingThresholdCents ? 0 : shopSettings.shippingFlatRateCents;

        params.append("shipping_options[0][shipping_rate_data][type]", "fixed_amount");
        params.append("shipping_options[0][shipping_rate_data][fixed_amount][amount]", String(shippingCents));
        params.append("shipping_options[0][shipping_rate_data][fixed_amount][currency]", "usd");
        params.append(
          "shipping_options[0][shipping_rate_data][display_name]",
          shippingCents === 0 ? "Free Shipping" : "Standard Shipping"
        );

        params.append("metadata[store_slug]", slug);
        params.append("metadata[items]", JSON.stringify(itemsMeta));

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
          return new Response(JSON.stringify({ error: session.error?.message || "Stripe checkout failed." }), {
            status: 400,
            headers: jsonHeaders,
          });
        }

        return new Response(JSON.stringify({ url: session.url }), { headers: jsonHeaders });
      }

      // 7. VERIFY CHECKOUT SESSION (GET /s/<slug>/api/checkout-status?session_id=...)
      if (subPath === "/api/checkout-status" && request.method === "GET") {
        const sessionId = url.searchParams.get("session_id");
        if (!sessionId || !meta.stripeAccountId) {
          return new Response(JSON.stringify({ paid: false }), { headers: jsonHeaders });
        }

        const stripeHost = atob("YXBpLnN0cmlwZS5jb20=");
        const stripeRes = await fetch(`https://${stripeHost}/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
          headers: {
            "Authorization": "Bearer " + env.STRIPE_SECRET_KEY,
            "Stripe-Account": meta.stripeAccountId,
          },
        });
        if (!stripeRes.ok) {
          return new Response(JSON.stringify({ paid: false }), { headers: jsonHeaders });
        }

        const session = await stripeRes.json();
        const paid = session.payment_status === "paid";
        if (paid && session.metadata?.items) {
          let itemsMeta = [];
          try {
            itemsMeta = JSON.parse(session.metadata.items);
          } catch {}
          await deductStockOnce(
            slug,
            `session_${session.id}`,
            itemsMeta,
            session.customer_details || {},
            session.amount_total || 0,
            session.id
          );
        }

        return new Response(
          JSON.stringify({
            paid,
            customerEmail: session.customer_details?.email || "",
            amountTotal: session.amount_total || 0,
          }),
          { headers: jsonHeaders }
        );
      }

      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: jsonHeaders });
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
