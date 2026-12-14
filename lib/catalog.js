// products.json の読み込みと、カート内容のサーバー側検証。
// 価格・在庫は必ずここ（サーバー側）で確認し、クライアントから送られた金額は信用しません。
import { readFile } from "node:fs/promises";
import path from "node:path";

export async function loadCatalog() {
  const file = path.join(process.cwd(), "products.json");
  const text = await readFile(file, "utf8");
  return JSON.parse(text);
}

export class CartError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 400;
  }
}

/**
 * クライアントから送られた items: [{productId, color, size, quantity}] を検証し、
 * products.json の価格で明細を組み立てて返す。不正があれば CartError を投げる。
 */
export function validateCart(catalog, items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new CartError("カートが空です。");
  }
  if (items.length > 50) {
    throw new CartError("カートの明細が多すぎます。");
  }

  const products = new Map((catalog.products || []).map((p) => [p.id, p]));
  // 在庫は「商品×サイズ」単位（カラー共通）なので、カラーをまたいで合算して判定する
  const requestedBySize = new Map();
  const lines = [];

  for (const item of items) {
    const productId = String(item?.productId || "");
    const colorName = String(item?.color || "");
    const sizeName = String(item?.size || "");
    const quantity = item?.quantity;

    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new CartError("数量が正しくありません。");
    }

    const product = products.get(productId);
    if (!product || product.published === false) {
      throw new CartError(`販売していない商品が含まれています: ${productId || "(不明)"}`);
    }
    if (!Number.isInteger(product.price) || product.price <= 0) {
      throw new CartError(`商品「${product.name}」の価格設定が正しくありません。`);
    }

    const color = (product.colors || []).find((c) => c.name === colorName);
    if (!color) {
      throw new CartError(`商品「${product.name}」のカラー「${colorName}」は販売していません。`);
    }

    const size = (product.sizes || []).find((s) => s.name === sizeName);
    if (!size) {
      throw new CartError(`商品「${product.name}」のサイズ「${sizeName}」は販売していません。`);
    }

    const key = `${productId}__${sizeName}`;
    const total = (requestedBySize.get(key) || 0) + quantity;
    if (total > (size.stock ?? 0)) {
      throw new CartError(
        `商品「${product.name}」(${sizeName}) の在庫が不足しています（在庫 ${size.stock ?? 0} 点）。`
      );
    }
    requestedBySize.set(key, total);

    lines.push({
      productId,
      name: product.name,
      color: colorName,
      size: sizeName,
      quantity,
      unitAmount: product.price,
      image: color.image || "",
    });
  }

  const subtotal = lines.reduce((sum, l) => sum + l.unitAmount * l.quantity, 0);
  const shippingFee = Number(catalog.store?.shippingFee ?? 0);
  const threshold = catalog.store?.freeShippingThreshold;
  const shipping =
    Number.isInteger(threshold) && threshold > 0 && subtotal >= threshold ? 0 : shippingFee;

  return { lines, subtotal, shipping, total: subtotal + shipping };
}

/** 注文明細を Stripe metadata 用のコンパクトな文字列にする（500文字制限対策で分割） */
export function encodeOrderItems(lines) {
  const compact = lines
    .map((l) => [l.productId, l.color, l.size, l.quantity].join("|"))
    .join(";");
  const chunks = {};
  for (let i = 0; i * 450 < compact.length; i++) {
    chunks[`order_items_${i + 1}`] = compact.slice(i * 450, (i + 1) * 450);
  }
  return chunks;
}

export function decodeOrderItems(metadata = {}) {
  const parts = Object.keys(metadata)
    .filter((k) => /^order_items_\d+$/.test(k))
    .sort((a, b) => Number(a.split("_").pop()) - Number(b.split("_").pop()))
    .map((k) => metadata[k]);
  const compact = parts.join("");
  if (!compact) return [];
  return compact.split(";").map((entry) => {
    const [productId, color, size, quantity] = entry.split("|");
    return { productId, color, size, quantity: Number(quantity) || 0 };
  });
}
