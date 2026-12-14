// Stripe Webhook を受ける Vercel サーバーレス関数。
// - 署名検証は crypto で手動実施（raw body が必要なため bodyParser を無効化）
// - checkout.session.completed（カード/PayPay の即時決済、コンビニの注文受付）
// - checkout.session.async_payment_succeeded（コンビニ入金完了）
// を処理し、注文をログ出力する。
// 任意機能（環境変数が設定されている場合のみ）:
// - Resend API で注文通知メール送信: RESEND_API_KEY, ORDER_NOTIFY_EMAIL（任意: ORDER_FROM_EMAIL）
// - GitHub 上の products.json の在庫を自動減算: GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO（任意: GITHUB_BRANCH）
// 任意機能が失敗しても Webhook には 200 を返します（Stripe の再送ループを防ぐため）。
import crypto from "node:crypto";
import { decodeOrderItems} from "../lib/catalog.js";

export const config = {
api: { bodyParser: false},
};

async function readRawBody(req) {
const chunks = [];
for await (const chunk of req) chunks.push(chunk);
return Buffer.concat(chunks);
}

function verifySignature(rawBody, signatureHeader, secret) {
if (!signatureHeader) return false;
const parts = Object.fromEntries(
signatureHeader.split(",").map((kv) => {
const i = kv.indexOf("=");
return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
})
);
const timestamp = Number(parts.t);
const signature = parts.v1;
if (!timestamp ||!signature) return false;
// 5分以上古い／未来のイベントはリプレイ攻撃対策として弾く
if (Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
const expected = crypto
.createHmac("sha256", secret)
.update(`${timestamp}.${rawBody.toString("utf8")}`)
.digest("hex");
const a = Buffer.from(expected);
const b = Buffer.from(signature);
return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function summarizeOrder(session, items) {
const d = session.customer_details || {};
const ship = session.shipping_details || session.collected_information?.shipping_details || {};
const addr = ship.address || d.address || {};
return {
sessionId: session.id,
paymentStatus: session.payment_status,
amountTotal: session.amount_total,
currency: session.currency,
customerName: ship.name || d.name || "",
email: d.email || "",
phone: d.phone || "",
address: [addr.postal_code, addr.state, addr.city, addr.line1, addr.line2]
.filter(Boolean)
.join(" "),
items,
};
}

async function sendOrderEmail(order) {
const apiKey = process.env.RESEND_API_KEY;
const to = process.env.ORDER_NOTIFY_EMAIL;
if (!apiKey ||!to) return; // 未設定ならスキップ
const from = process.env.ORDER_FROM_EMAIL || "Schön! <onboarding@resend.dev>";
const lines = order.items
.map((i) => `- ${i.productId} / ${i.color} / ${i.size} × ${i.quantity}`)
.join("\n");
const text = [
"Schön! に新しい注文（入金確認済み）が入りました。",
"",
`注文セッション: ${order.sessionId}`,
`合計: ¥${(order.amountTotal?? 0).toLocaleString("ja-JP")}`,
`お名前: ${order.customerName}`,
`メール: ${order.email}`,
`電話: ${order.phone}`,
`配送先: ${order.address}`,
"",
"明細:",
lines,
].join("\n");
const res = await fetch("https://api.resend.com/emails", {
method: "POST",
headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json"},
body: JSON.stringify({ from, to: [to], subject: "新しい注文が入りました", text}),
});
if (!res.ok) throw new Error(`Resend error: ${res.status} ${await res.text()}`);
}

// GitHub 上の products.json を更新して在庫を減算する（任意機能）。
// 同じセッションを二重処理しないよう processedStripeSessions に記録する。
async function decrementStockOnGitHub(sessionId, items) {
const token = process.env.GITHUB_TOKEN;
const owner = process.env.GITHUB_OWNER;
const repo = process.env.GITHUB_REPO;
const branch = process.env.GITHUB_BRANCH || "main";
if (!token ||!owner ||!repo) return { skipped: true};

const api = `https://api.github.com/repos/${owner}/${repo}/contents/products.json`;
const headers = {
Authorization: `Bearer ${token}`,
Accept: "application/vnd.github+json",
"X-GitHub-Api-Version": "2022-11-28",
};
const getRes = await fetch(`${api}?ref=${encodeURIComponent(branch)}`, { headers});
if (!getRes.ok) throw new Error(`GitHub GET products.json failed: ${getRes.status}`);
const file = await getRes.json();
const catalog = JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));

catalog.processedStripeSessions = catalog.processedStripeSessions || [];
if (catalog.processedStripeSessions.includes(sessionId)) {
return { duplicate: true};
}

for (const item of items) {
const product = (catalog.products || []).find((p) => p.id === item.productId);
const size = product?.sizes?.find((s) => s.name === item.size);
if (size) size.stock = Math.max(0, (size.stock?? 0) - item.quantity);
}
catalog.processedStripeSessions = [...catalog.processedStripeSessions, sessionId].slice(-200);

const putRes = await fetch(api, {
method: "PUT",
headers: {...headers, "Content-Type": "application/json"},
body: JSON.stringify({
message: `注文により在庫を更新 (${sessionId})`,
content: Buffer.from(JSON.stringify(catalog, null, 2) + "\n", "utf8").toString("base64"),
sha: file.sha,
branch,
}),
});
if (!putRes.ok) throw new Error(`GitHub PUT products.json failed: ${putRes.status} ${await putRes.text()}`);
return { updated: true};
}

async function handlePaidSession(session) {
const items = decodeOrderItems(session.metadata || {});
const order = summarizeOrder(session, items);
console.log("Schön! paid order:", JSON.stringify(order, null, 2));

// 在庫減算（任意）。二重処理ならメールも送らない
let stockResult = {};
try {
stockResult = await decrementStockOnGitHub(session.id, items);
} catch (e) {
console.error("Stock decrement failed (continuing):", e);
}
if (stockResult.duplicate) {
console.log("Duplicate webhook for session, skipping email:", session.id);
return;
}

try {
await sendOrderEmail(order);
} catch (e) {
console.error("Order email failed (continuing):", e);
}
}

export default async function handler(req, res) {
if (req.method!== "POST") {
return res.status(405).json({ error: "Method Not Allowed"});
}
const secret = process.env.STRIPE_WEBHOOK_SECRET;
if (!secret) {
console.error("STRIPE_WEBHOOK_SECRET is not configured");
return res.status(500).json({ error: "Webhook secret is not configured"});
}

const rawBody = await readRawBody(req);
if (!verifySignature(rawBody, req.headers["stripe-signature"], secret)) {
console.error("Stripe webhook signature verification failed");
return res.status(400).json({ error: "Invalid signature"});
}

let event;
try {
event = JSON.parse(rawBody.toString("utf8"));
} catch {
return res.status(400).json({ error: "Invalid JSON"});
}

try {
const session = event.data?.object;
switch (event.type) {
case "checkout.session.completed":
if (session.payment_status === "paid") {
await handlePaidSession(session); // カード / PayPay
} else {
// コンビニ払い等：注文受付のみ。入金後に async_payment_succeeded が来る
console.log(
"Schön! order awaiting payment (konbini etc.):",
session.id,
JSON.stringify(decodeOrderItems(session.metadata || {}))
);
}
break;
case "checkout.session.async_payment_succeeded":
await handlePaidSession(session); // コンビニ入金完了
break;
case "checkout.session.async_payment_failed":
case "checkout.session.expired":
console.log("Schön! payment failed/expired:", event.type, session?.id);
break;
default:
console.log("Unhandled Stripe event:", event.type);
}
} catch (e) {
// 処理に失敗しても 200 を返し、Stripe の無限再送を避ける（ログで確認する）
console.error("Webhook handling error:", e);
}

return res.status(200).json({ received: true});
}
