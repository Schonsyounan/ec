# Schön! Official Online Store

アパレルブランド「Schön!」のECサイトです。

- 商品データは `products.json` に集約し、管理画面（`admin.html`）から気軽に追加・編集できます（GitHubをCMSとして使う方式。DB不要）
- カテゴリ分け（Tシャツ / ロンT / パーカー、追加可能）
- 決済は **Stripe Checkout**（クレジットカード / PayPay / コンビニ払い）
- 配送先住所・電話番号はStripeの決済ページで収集します

## ファイル構成

| ファイル | 役割 |
|---|---|
| `index.html` | トップページ（商品一覧・カテゴリ絞り込み・商品モーダル・カート） |
| `admin.html` | 商品投稿の管理画面（GitHub APIで `products.json` と画像を更新） |
| `legal.html` | 特定商取引法に基づく表記・配送・返品・プライバシーポリシー・お問い合わせ |
| `thanks.html` | 注文完了ページ |
| `products.json` | 商品・カテゴリ・送料の設定データ |
| `images/` | 商品画像 |
| `assets/` | ヒーローの背景テクスチャ、About画像 |
| `api/create-checkout-session.js` | Stripe Checkoutセッション作成（価格・在庫をサーバー側で検証） |
| `api/stripe-webhook.js` | Stripe Webhook受信（入金確認・注文ログ・任意でメール通知と在庫減算） |
| `lib/catalog.js` | 商品データ読み込みとカート検証の共通処理 |

---

## セットアップ手順

### 1. GitHubにpushする

1. GitHubで新しいリポジトリを作成します（例：`schon-store`。公開・非公開どちらでもOK）
2. このフォルダの中身をpushします

```bash
cd schon-store
git init
git add.
git commit -m "Schön! store"
git branch -M main
git remote add origin https://github.com/<ユーザー名>/schon-store.git
git push -u origin main
```

> **注意：GitHub Pagesでは公開しないでください。** GitHub Pagesは静的ファイルしか配信できず、`api/` のサーバーレス関数（決済処理）が動きません。公開先は次のVercelです。

### 2. Vercelに接続してデプロイする

1. [Vercel](https://vercel.com/) にGitHubアカウントでログイン
2. 「Add New… → Project」から上記のリポジトリをImport
3. Framework Presetは「Other」のままでOK（ビルド設定は不要）。そのまま「Deploy」
4. デプロイ完了後、`https://<プロジェクト名>.vercel.app` でサイトが表示されることを確認

以降、`main` ブランチにpushするたび（＝管理画面で商品を保存するたび）に自動で再デプロイされます。

### 3. Stripeアカウントを作成し、決済方法を有効化する

1. [Stripe](https://stripe.com/jp) でアカウントを作成し、本人確認・振込先口座などの事業者情報を登録します（本番決済には審査があります）
2. Stripeダッシュボードの「設定 → 決済手段」で以下を有効化します
- **カード**（Visa / Mastercard / JCB / Amex など）
- **PayPay**
- **コンビニ決済**（ファミリーマート、ローソン、ミニストップ、セイコーマート。※セブン-イレブンはStripeのコンビニ決済に対応していません）
3. PayPayとコンビニ決済は、Stripe側の追加審査があります。ダッシュボードの案内に従って申請し、承認されるまで待ちます。特商法ページ（`legal.html`）が公開されていることが審査条件になる場合があるため、先にを埋めて公開しておくとスムーズです
4. 決済手数料の目安：カード3.6% / コンビニ3.6%（最低120円）/ PayPay 3.98%（最新の料率はStripe公式の料金ページで確認してください）

### 4. 環境変数を設定する（Vercel）

Vercelのプロジェクト画面で「Settings → Environment Variables」に以下を設定し、再デプロイします（`.env.example` も参照）。

| 変数名 | 必須 | 内容 |
|---|---|---|
| `STRIPE_SECRET_KEY` | ✅ | Stripeのシークレットキー。テスト時は `sk_test_...`、本番は `sk_live_...`（ダッシュボード「開発者 → APIキー」） |
| `STRIPE_WEBHOOK_SECRET` | ✅ | 次の手順5で発行される `whsec_...` |
| `SITE_URL` | 任意 | `https://schon-aus.jp`（未設定ならアクセス元のドメインを使用） |
| `RESEND_API_KEY` | 任意 | 注文通知メール用（[Resend](https://resend.com/) のAPIキー） |
| `ORDER_NOTIFY_EMAIL` | 任意 | 注文通知の送り先メールアドレス |
| `ORDER_FROM_EMAIL` | 任意 | 送信元。未設定時はResendのテスト用アドレス。独自ドメインから送る場合はResendでドメイン認証が必要 |
| `GITHUB_TOKEN` | 任意 | 在庫自動減算用PAT（手順6と同じ権限のもの） |
| `GITHUB_OWNER` | 任意 | リポジトリのowner |
| `GITHUB_REPO` | 任意 | リポジトリ名 |
| `GITHUB_BRANCH` | 任意 | 通常は `main` |

> シークレットキーはコードやGitHubに絶対に書かないでください。Vercelの環境変数にだけ入れます。

### 5. Stripe Webhookを登録する

1. Stripeダッシュボード「開発者 → Webhook → エンドポイントを追加」
2. URLに `https://schon-aus.jp/api/stripe-webhook`（ドメイン移行前は `https://<プロジェクト名>.vercel.app/api/stripe-webhook`）を入力
3. イベントは以下を選択
- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
4. 発行された署名シークレット（`whsec_...`）を、Vercelの `STRIPE_WEBHOOK_SECRET` に設定して再デプロイ

Webhookでは、カード/PayPayの入金完了と、コンビニ払いの入金完了（`async_payment_succeeded`）を検知して注文をログ出力します。コンビニ払いは「注文受付→3日以内に入金→入金確認後に発送」という流れになります。**入金確認前に発送しないでください。**

注文内容の確認方法：
- Stripeダッシュボードの「支払い」一覧（配送先住所・電話番号・明細も確認できます）
- Vercelの「Logs」に注文ログが出力されます
- `RESEND_API_KEY` と `ORDER_NOTIFY_EMAIL` を設定すると、入金確認のたびにメールでも通知されます
- `GITHUB_TOKEN` 等を設定すると、入金確認のたびに `products.json` の在庫が自動で減ります（設定しない場合は、管理画面で手動で在庫を減らしてください）

### 6. 独自ドメイン schon-aus.jp をVercelへ向ける

1. Vercelのプロジェクト「Settings → Domains」で `schon-aus.jp` と `www.schon-aus.jp` を追加
2. ドメイン管理画面（取得したレジストラ）で、Vercelに表示されるDNSレコードを設定します。一般的には：
- `schon-aus.jp`（Aレコード）→ Vercelが指定するIP
- `www`（CNAME）→ `cname.vercel-dns.com`
- ※正確な値はVercelの画面表示に従ってください
3. DNSが反映されると自動でHTTPS化されます（数分〜最大48時間程度）
4. ドメイン切り替え後、Stripe WebhookのURL（手順5）が新ドメインになっているか確認してください

### 7. 管理画面用のGitHub PATを発行し、商品を投稿する

管理画面（`https://schon-aus.jp/admin.html`）は、GitHubのAPI経由で `products.json` と画像を更新します。そのためのトークン（PAT）を発行します。

1. GitHub「Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token」
2. 設定内容：
- Token name：`schon-store-admin` など
- Expiration：任意（90日など。期限が切れたら再発行）
- Repository access：**Only select repositories** でこのリポジトリだけを選択
- Permissions → Repository permissions → **Contents：Read and write**（それ以外は不要）
3. 発行されたトークン（`github_pat_...`）をコピー
4. `admin.html` を開き、owner / repo / ブランチ / PATを入力して「接続して商品を読み込む」
5. 商品を選んで編集、または「新しい商品を追加」から投稿。画像はファイル選択でアップロードできます
6. 「保存して公開に反映する」を押すとGitHubにコミットされ、Vercelが自動再デプロイします（反映まで1分ほど）

セキュリティ上の注意：
- PATは入力したブラウザのlocalStorageにだけ保存され、送信先は `api.github.com` のみです
- 共有パソコンでは使用後に「保存した設定を消す」を押してください
- PATを他人に渡したり、コードに書いたりしないでください

### 8. テスト決済で動作確認する

本番キーを入れる前に、テストキー（`sk_test_...`）で一通り確認します。テスト用のWebhookも別途登録が必要です（Stripeダッシュボードの「テストモード」で手順5と同じ登録を行い、テスト用の `whsec_...` を使う）。

- テストカード：`4242 4242 4242 4242`、有効期限は未来の日付、CVCは任意の3桁
- カートに商品を入れ、CHECKOUT → Stripeの決済ページで配送先・電話番号を入力して支払い → `thanks.html` に戻ることを確認
- Stripeダッシュボード（テストモード）の「支払い」に注文が表示され、Webhookが200で成功していることを確認
- PayPay / コンビニ払いはテストモードでも選択肢として表示されます（実際の入金フローは本番で確認）

確認できたら、Vercelの環境変数を本番キー（`sk_live_...` と本番用 `whsec_...`）に差し替えて再デプロイします。

---

## 販売開始前チェックリスト

- [] `legal.html` のをすべて実際の情報に書き換えた（事業者名・住所・電話・メール・発送目安・返品条件・サイズ寸法など）
- [] 商品モーダルのサイズ寸法表（`index.html` 内）のを実寸に書き換えた
- [] 既存5商品の在庫数を確認した（**初期値は仮で各サイズ10点**になっています。管理画面で実際の在庫に直してください）
- [] 商品のカラー名（ホワイト/ブラック）と画像の対応が正しいか確認した
- [] Stripeの本番審査が完了し、カード / PayPay / コンビニ決済が有効化されている
- [] Vercelの環境変数が本番キーになっている（`sk_live_...` / 本番用 `whsec_...`）
- [] Stripe WebhookのURLが `https://schon-aus.jp/api/stripe-webhook` になっている
- [] テスト決済で「決済→注文確認（Stripeダッシュボード）→発送情報の取得」まで確認した
- [] 独自ドメインでHTTPS表示できることを確認した
- [] 注文が入ったときの確認方法（Stripeダッシュボード／メール通知）を決めた
- [] 在庫の減らし方を決めた（自動減算を設定するか、管理画面で手動か）

## 運用メモ

- **商品の追加・編集・削除・公開/非公開**：管理画面から。価格・在庫・カテゴリ・送料も管理画面で変更できます
- **カテゴリの追加**：管理画面の「カテゴリ・送料の設定」から（例：キャップ）。トップページの絞り込みタブに自動で出ます
- **在庫**：サイズ単位（カラー共通）です。在庫0のサイズは自動で完売表示になります
- **送料**：初期値は全国一律1,000円。送料無料条件（例：10,000円以上で無料）も管理画面で設定できます
- **コンビニ払いの期限**：注文後3日（`api/create-checkout-session.js` の `expires_after_days` で変更可能）。期限切れの注文は自動で失効します
- 商品IDは公開後に変更しないでください（注文履歴やカートとの対応が崩れます）
