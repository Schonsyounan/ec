// 管理画面用API。パスワード（ADMIN_PASSWORD）で認証し、
// サーバー側の GITHUB_TOKEN で products.json / 画像を更新する。
const OWNER = process.env.GITHUB_OWNER || "Schonsyounan";
const REPO = process.env.GITHUB_REPO || "ec";
const BRANCH = process.env.GITHUB_BRANCH || "main";

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function gh(path, options = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`GitHub API エラー (${res.status}): ${data.message || "不明なエラー"}`);
  return data;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  if (!process.env.ADMIN_PASSWORD || !process.env.GITHUB_TOKEN) {
    return json(res, 500, { error: "管理画面の設定が未完了です（ADMIN_PASSWORD / GITHUB_TOKEN）" });
  }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  if (body.password !== process.env.ADMIN_PASSWORD) {
    return json(res, 401, { error: "パスワードが違います" });
  }
  try {
    if (body.action === "load") {
      const file = await gh(`/repos/${OWNER}/${REPO}/contents/products.json?ref=${encodeURIComponent(BRANCH)}`);
      const catalog = JSON.parse(Buffer.from(file.content, "base64").toString("utf8"));
      return json(res, 200, { catalog, sha: file.sha });
    }
    if (body.action === "save") {
      const result = await gh(`/repos/${OWNER}/${REPO}/contents/products.json`, {
        method: "PUT",
        body: JSON.stringify({
          message: body.message || "商品情報を更新",
          content: Buffer.from(JSON.stringify(body.catalog, null, 2) + "\n", "utf8").toString("base64"),
          sha: body.sha,
          branch: BRANCH,
        }),
      });
      return json(res, 200, { sha: result.content.sha });
    }
    if (body.action === "upload") {
      const path = String(body.path || "");
      if (!/^images\/[A-Za-z0-9._-]+$/.test(path)) return json(res, 400, { error: "画像パスが不正です" });
      await gh(`/repos/${OWNER}/${REPO}/contents/${path}`, {
        method: "PUT",
        body: JSON.stringify({ message: `商品画像を追加: ${path}`, content: body.content, branch: BRANCH }),
      });
      return json(res, 200, { path });
    }
    return json(res, 400, { error: "不明な操作です" });
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
};
