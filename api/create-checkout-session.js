// Stripe Checkout セッションを作成する Vercel サーバーレス関数。
// npm 依存なし。Stripe REST API を fetch で直接叩きます。
// 必要な環境変数: STRIPE_SECRET_KEY（任意: SITE_URL）
import { loadCatalog, validateCart, encodeOrderItems, CartError } from "../lib/catalog.js";

// ネストしたオブジェクトを Stripe API のフォーム形式 (a[b][0]=...) に平坦化する
function flatten(obj, prefix, out) {
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        if (v !== null && typeof v === "object") flatten(v, `${name}[${i}]`, out);
        else out.append(`${name}[${i}]`, String(v));
      });
    } else if (typeof value === "object") {
      flatten(value, name, out);
    } else {
      out.append(name, String(value));
    }
  }
  return out;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    console.error("STRIPE_SECRET_KEY is not configured");
    return res.status(500).json({ error: "決済の設定が完了していません。" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const catalog = await loadCatalog();
    // 価格・在庫はサーバー側の products.json で検証（クライアントの金額は使わない）
    const { lines, shipping } = validateCart(catalog, body.items);

    const origin =
      process.env.SITE_URL?.replace(/\/$/, "") ||
      req.headers.origin ||
      `https://${req.headers.host}`;

    const params = {
      mode: "payment",
      locale: "ja",
      // カード / PayPay / コンビニ払い（Stripe ダッシュボードで有効化が必要）
      payment_method_types: ["card", "paypay", "konbini"],
      payment_method_options: {
        konbini: {
          // コンビニでの支払い期限（日数）。期限を過ぎると注文は自動で失効します
          expires_after_days: 3,
        },
      },
      line_items: lines.map((l) => ({
        quantity: l.quantity,
        price_data: {
          currency: catalog.store?.currency || "jpy",
          unit_amount: l.unitAmount,
          product_data: {
            name: `${l.name}（${l.color} / ${l.size}）`,
            ...(l.image && origin.startsWith("https://")
              ? { images: [`${origin}/${l.image.replace(/^\//, "")}`] }
              : {}),
          },
        },
      })),
      // 送料（products.json の store.shippingFee。無料条件を満たすと0円）
      shipping_options: [
        {
          shipping_rate_data: {
            type: "fixed_amount",
            fixed_amount: { amount: shipping, currency: catalog.store?.currency || "jpy" },
            display_name: shipping === 0 ? "送料無料" : "送料",
          },
        },
      ],
      // 配送先住所（日本国内）と電話番号を収集
      shipping_address_collection: { allowed_countries: ["JP"] },
      phone_number_collection: { enabled: true },
      success_url: `${origin}/thanks.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/?checkout=cancel`,
      metadata: encodeOrderItems(lines),
    };

    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: flatten(params, "", new URLSearchParams()).toString(),
    });

    const data = await response.json();
    if (!response.ok) {
      console.error("Stripe API error:", JSON.stringify(data));
      return res.status(502).json({
        error:
          "決済ページを作成できませんでした。PayPay／コンビニ決済が Stripe で有効化されているか確認してください。",
      });
    }

    return res.status(200).json({ url: data.url });
  } catch (error) {
    if (error instanceof CartError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error("create-checkout-session error:", error);
    return res.status(500).json({ error: "決済の開始に失敗しました。時間をおいて再度お試しください。" });
  }
}
