# セキュリティ更新の運用手順

## 適用前

1. 本番 Worker のデプロイ元コミット、環境変数名、DB接続ロール、CloudflareのWAF設定を確認します。秘密値は記録しません。
2. DBバックアップと復元方法を確認します。まず複製したステージングDBで検証してください。
3. `JWT_SECRET_KEY`、`RATE_LIMIT_SECRET`、`IDENTITY_SECRET` に、それぞれ独立した暗号学的乱数を32バイト以上設定します。Cloudflareでは Worker secrets を使用します。ローカルは `.env.example` を参考に `DATABASE_URL` を設定します。実値はコミットしません。
4. プロキシを利用する場合は、ブラウザーから見えるHTTPSのオリジンを `APP_ORIGIN` に設定します。内部HTTPのURLや転送ヘッダーは信頼しません。
5. 旧環境変数と公開履歴を点検し、漏えいした実値は交換します。JWT鍵の交換で管理者は再ログインが必要です。識別子鍵の交換で同じIPの日次IDと新規トリップが変わります。既存投稿の値は保持されます。
6. 本番 Worker は Hyperdrive 経由で接続します。Hyperdrive の TLS を verify-full に設定し、Supabase の公式 CA と接続ロールを確認します。権限はアプリの投稿・設定操作と `app_security.rate_limits` の SELECT/INSERT/UPDATE/DELETE に限定します。マイグレーションは別の所有者ロールで実行します。

### 既存DBの事前確認

既存の VakKarma DB では、所有者権限で `ops/supabase/preflight.sql` を実行します。結果は列権限、RLS、公開ビュー、孤立投稿の有無を示します。投稿本文やパスワードは出力しません。孤立投稿の確認は全表を読む場合があるため、負荷の低い時間に実行してください。

`dbmate_history_exists` が true の場合は `SELECT version FROM public.schema_migrations ORDER BY version;` で適用済みバージョンを確認します。既存テーブルがあるのに初期マイグレーションの履歴がない場合は移行を停止し、実際のスキーマと履歴を照合してください。履歴を推測で追加しないでください。

Supabase のバックアップが利用できない場合は、接続先を確認して `pg_dump` で対象テーブルのスキーマとデータを暗号化された保管先へ退避し、隔離DBで復元を試します。権限とポリシーも保存してください。復元を確認するまで本番の変更に進みません。

Supabase Free では定期バックアップを利用できません。プロジェクトの Connect から Direct connection を取得します。IPv6 接続が使えない場合は Session pooler の 5432 番を選びます。DBパスワードは秘密値管理ツールから渡し、コマンド履歴やGitに残さないでください。接続時は証明書を検証します。

Node.js から Supabase に直接接続する管理者設定ツールでは、公式 CA のファイルパスを `NODE_EXTRA_CA_CERTS` に設定してからプロセスを起動します。`pg_dump` では `PGSSLMODE=verify-full` と `PGSSLROOTCERT` を指定します。接続検証を無効にしないでください。
Supabase の公式手順では、ロール、スキーマ、データを分けて保存します。dbmate の履歴や公開権限も退避対象に含めてください。DBバックアップには Storage の実ファイル、プロジェクト設定、APIキーは含まれません。必要なものは別途安全に保管します。復元時は専用ロールのパスワードも再設定します。

[Supabase のバックアップと復元手順](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore)を参照してください。

### Cloudflare ステージング

`wrangler.jsonc` の `staging` は本番と異なる Worker 名を使います。専用の隔離DBを用意し、本番の接続URLや秘密鍵を流用しないでください。Cloudflare のログインと対象アカウントを確認します。

1. Supabase の Database Settings から公式 CA 証明書を取得します。
2. Cloudflare の Hyperdrive でステージング専用の設定を作成します。専用の非特権ロールを使い、証明書を登録し、Hyperdrive 用に有効化してから TLS を `verify-full` に設定します。クエリキャッシュは無効にします。認証や投稿直後の読み取りに古い結果を使わないためです。
3. `wrangler.jsonc` の `env.staging` に `hyperdrive` 配列を追加し、`binding` を `HYPERDRIVE`、`id` を作成した設定の ID にします。本番は別の Hyperdrive 設定を作り、トップレベルに同じ形式で登録します。接続パスワードを設定ファイルに書かないでください。
4. ステージング専用の `JWT_SECRET_KEY`、`RATE_LIMIT_SECRET`、`IDENTITY_SECRET` を Worker secrets に設定し、`APP_ORIGIN` にステージングの HTTPS オリジンを設定します。リモート Worker は `HYPERDRIVE` がない場合に接続を拒否します。

本番では `preview_urls=false` を設定します。旧バージョンの公開URLから古い認証処理が呼び出されることを防ぎます。

静的アセットは public/.assetsignore で ssets、onts、avicon.svg のみに限定します。ビルド後に /index.js と /.vite/manifest.json が公開されていないことを確認してください。

Cloudflare の設定後は Hyperdrive の TLS モード、CA、キャッシュ無効を管理画面で確認してください。設定 ID は秘密値ではありません。ステージングと本番で異なる ID を使います。ローカルの Wrangler では `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` に合成テスト用の接続先を一時設定できます。この検証では Hyperdrive 自体の TLS とキャッシュは確認できません。

[Hyperdrive の TLS 設定](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/)と[キャッシュ設定](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)を参照してください。
ステージングの URL と接続先を確認してから、`pnpm run build:workers`、`pnpm exec wrangler deploy --env staging --dry-run` を実行します。実配置は専用DBの移行後に `pnpm exec wrangler deploy --env staging` で行います。

## ステージングでの適用

1. `pnpm install --frozen-lockfile`、`pnpm run typecheck`、`pnpm run lint`、`pnpm test`、`pnpm run build:workers` を実行します。DB統合テストには専用のローカル `TEST_DATABASE_URL` が必要です。CIでは一時PostgreSQLを使用します。
2. DBマイグレーションを確認し、`pnpm run migrateup` を対象ステージングDBに対して実行します。接続先を必ず確認してください。新しいアプリはレート制限テーブルがない場合に投稿とログインを503で停止します。
移行用ロールでマイグレーションを実行した後、専用の非特権 LOGIN ロールを用意します。パスワードは安全な経路で設定してください。`ops/supabase/configure-app-role.sql` の `vakkarma_app` をそのロール名に置き換えて所有者として一度実行します。既存ロールの権限とポリシーを確認し、匿名・認証済みロールには付与しません。このSQLはRLS用ポリシーと必要なSQL権限を設定します。既存ポリシーと名前が衝突した場合は停止します。

3. 新しいWorkerをステージングに配置し、ログイン、設定変更、ログアウト、通常投稿、2chMate形式の投稿、sage、dat取得、同時投稿を確認します。管理者の旧セッションは無効になります。
4. 本番は Worker の Rate Limiting バインディングで GET と HEAD を IP ごとに毎分300回を目安に制限します。Cloudflare の拠点ごとの概算値なので、共有回線の影響を監視してください。POST は DB で IP ごとの固定1分窓を使い、管理者ログイン5回、投稿20回に制限します。複数IPによる攻撃には追加の対策が必要です。期限切れレート記録は低頻度で削除します。
5. ブラウザーのCSP違反を確認します。本番では `ENFORCE_CSP=true` で強制します。新しい環境では Report-Only で確認してから有効にしてください。

### ステージングの動作確認

専用DBに接続したステージング Worker の URL を `STAGING_ORIGIN` に設定します。管理者パスワードは秘密値管理ツールから、実行プロセスの `STAGING_ADMIN_PASSWORD` に一時的に渡してください。値をGitやコマンド履歴に残さないでください。

```powershell
pnpm run check:staging --allow-staging-writes
```

このコマンドは `vakkarma-main-staging.papehiko.workers.dev` にだけ接続します。別アカウントを使う場合は接続先を独立に確認し、検証コードの許可先を変更してください。ログインとCSRF拒否、スレッド作成、返信、sage、旧形式の投稿と返信、dat取得、同時投稿、ログアウトを確認します。実行ごとにステージングへ3スレッドと7返信を作成します。連続実行で429が出た場合は、1分以上待ち、先の投稿が残っていないか確認してください。実行後は環境変数からパスワードを取り除いてください。

## Supabase Data API の権限縮小

`ops/supabase/lockdown-public-api.sql` は手動適用用です。自動マイグレーションには含めていません。公開API利用者への影響を確認してから適用します。

1. 実際のアプリ接続ロールが権限変更後も直接SQLを実行できることをステージングで確認します。現在のAPI利用者を調べ、`mail` の公開要否を決めます。
2. 匿名キーで `threads?select=id&limit=1` が読めることを確認します。保守ツールはこの読み取りを使用します。SQL適用後も同じ確認を行います。
3. 匿名・認証済みキーで `responses`、`config`、`threads` の非公開列を取得できないことを検証します。投稿本文を返す公開ビューが必要なら、公開列を別途明示して設計してください。
4. 既存の表・列権限とRLSポリシーを事前に保存します。公開ビュー、関数の実行権限、ロール継承、デフォルト権限からのアクセスも確認します。SQLは現在の公開アクセスを縮小します。権限が異なる環境では事前にSQLを見直します。

## 外部キー制約

旧Workerがすべて停止した後、バックアップを確認してから `ops/supabase/enforce-conversation-foreign-key.sql` を適用できます。孤立投稿があれば処理を停止します。修復内容は別途確認してください。制約適用後に旧Workerへ戻す場合は、先に制約を外す手順が必要です。

## 本番移行と切り戻し

ステージング合格後にバックアップを確認し、DBマイグレーション、Worker配置、動作確認の順に進めます。公開権限縮小は別の変更として確認後に適用します。旧Workerの再配置に必要なバージョンを記録してください。

問題が起きた場合はWorkerを直前の確認済みバージョンに戻します。権限変更の切り戻しは事前に保存したGRANTとポリシーを使い、公開範囲の再拡大を確認します。新テーブルは旧Workerが動く限り残せます。投稿データを削除する down migration は本番で実行しません。

## 互換性と制限

- スレッド一覧は更新順の1000件までです。全件取得と範囲取得は1000件までです。長いスレッドは範囲を分割してください。dat全件取得で1000件を超える場合は取得を拒否します。
- スレッドキーの秒単位の重複は最大10候補まで調整します。同時投稿が極端に多い場合は再試行が必要です。
- 投稿本文を含む変更リクエストは64 KiBまでです。
- 管理者パスワード変更時は12文字以上、UTF-8で72バイト以内を使用します。既存パスワードはログイン時に直ちに変更されません。
- 同じトリップ鍵でも旧方式と新方式の表示は異なります。切替を利用者に告知してください。鍵は安全に保管し、通常運用では変更しません。
- ログにはパスワード、秘密鍵、IP、メール、投稿本文を残さないよう運用します。CloudflareとDBのログ保持期間も確認してください。

## DB 全体の復元試験

掲示板の表とポリシーは隔離 DB で復元を確認します。全体バックアップには Supabase 固有の拡張と管理スキーマが含まれます。全体の検証には対応する PostgreSQL バージョンの隔離 Supabase 環境が必要です。通常の PostgreSQL で supabase_vault が見つからない場合は復元を中止してください。

[Supabase のローカル復元手順](https://supabase.com/docs/guides/local-development/restoring-downloaded-backup)に従い、バックアップ形式とバージョンを確認します。復元後は表の件数、外部キー、RLS、ロールと権限を照合します。Storage の実ファイルは別途保管してください。
