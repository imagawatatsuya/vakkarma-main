<div align="center">
  <img src="./public/favicon.svg" width="100" height="80" />
  <h1>VakKarma</h1>
  <img src="./readme/screenshot1.png" />
  <p>2ちゃんねる風のスレッドフロート型BBS</p>
</div>

## 概要

VakKarma は、2 ちゃんねる風のスレッドフロート型 BBS です。  
ゼロちゃんねるプラスを参考に開発されました。

[掲示板データのバックアップと復元](#掲示板データのバックアップと復元) へ進む

### 主な特徴

- [ゼロちゃんねるプラス](https://ja.osdn.net/projects/zerochplus/)に似た UI
- スレッドフロート型
- クライアントサイドで JavaScript を使用しない動作
- レスポンシブデザインへの対応(Tailwind CSS を採用)
- 1 コマンドでデプロイ(docker compose を採用)
- [ChMate](https://play.google.com/store/apps/details?id=jp.co.airfront.android.a2chMate&hl=ja)への対応
- モダンで開発体験の良い技術スタック
- DDD に基づいた設計とレイヤー分割

## インストール

### ローカルで試す

Node.js 22.13以降、pnpm 10.7.1、Dockerを用意します。依存関係を固定してインストールします。

```bash
pnpm install --frozen-lockfile
```

Windowsでは `Copy-Item .env.example .env` を実行します。macOS/Linuxでは `cp .env.example .env` を使います。
`.env` のデータベース情報を設定し、`JWT_SECRET_KEY`、`RATE_LIMIT_SECRET`、`IDENTITY_SECRET` に独立した乱数を設定します。
乱数は `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` で生成できます。秘密値をGitに登録しないでください。

ローカルDBを起動してマイグレーションを実行します。

```bash
docker compose -f docker-compose.dev.yml up -d
pnpm run migrateup
pnpm run admin:password
pnpm run dev
```

`admin:password` はパスワードを画面に表示せずに設定します。12文字以上、UTF-8で72バイト以内にしてください。
起動後は表示されたローカルURLを開きます。開発サーバーはループバックだけで待ち受けます。

### Cloudflare Workers

1. PostgreSQLを用意し、マイグレーション用の接続先で `pnpm run migrateup` を実行します。既存DBの場合はバックアップを先に確認します。
2. `pnpm run admin:password` で管理者パスワードを設定します。接続先を確認して実行してください。
3. Workerの接続ロールを用意し、Wranglerで `DATABASE_URL`、`JWT_SECRET_KEY`、`RATE_LIMIT_SECRET`、`IDENTITY_SECRET`、`APP_ORIGIN` を設定します。
4. `pnpm run build:workers` で検証します。本番は main へのマージ後に Cloudflare Workers Builds が自動配置します。ステージングで投稿と管理者操作を確認し、GitHub Actions と Cloudflare の配置結果を確認してください。

各秘密値は `pnpm exec wrangler secret put 変数名` で入力できます。接続先にはTLS証明書を検証できるホスト名を使います。
本番移行、Supabaseの公開権限、切り戻しの詳細は [運用手順](./docs/security-operations.md) を参照してください。

### Docker Compose

`docker-compose.prod.yml` はホストの `127.0.0.1:80` に公開します。外部公開にはHTTPSを終端する信頼済みのリバースプロキシを別途用意してください。
`.env` に `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`TRUSTED_PROXY_ID`、`DOCKER_DATABASE_URL`、`APP_ORIGIN` と上記3種類の秘密値を設定します。`APP_ORIGIN` はブラウザーで開くHTTPSのオリジンを指定します。
`DOCKER_DATABASE_URL` のパスワードはURL用にエンコードしてください。内部DB接続はComposeネットワーク内の平文通信を明示的に許可しています。

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml run --rm --no-deps -it --entrypoint bun app /dist/scripts/set-admin-password.mjs
```

リバースプロキシから実際のクライアントIPが正しく伝わることを確認してください。
パスワード初期値が無効な環境では設定完了まで管理者ログインできません。

## 掲示板データのバックアップと復元

**投稿や設定を失ったときは、まず別の空の DB に復元します。** 稼働中の DB は残してください。バックアップを取った後の投稿や設定変更は、そのファイルからは戻せません。

- **これから保存する方**は手順 1 から進めます。DB の移行前や更新前にも保存してください。
- **すでに `.dump` がある方**は手順 2 から進めます。
- **`public-schema.dump.pgp` がある方**は末尾の「暗号化済みバックアップを確認する」を参照してください。

以下は Supabase 上の VakKarma 専用 DB を Windows の PowerShell 7 から扱う例です。スレッド、レス、掲示板設定、移行履歴を含む `public` と、投稿制限用の `app_security` を保存します。制限カウンターの中身は除外します。同じスキーマ内の別アプリのデータも対象になります。

Supabase の Auth、Storage、Vault、DB ロール自体、Cloudflare の秘密値は含みません。接続情報や鍵は別途、安全な場所に保管してください。

### 1. バックアップを作る

1. PostgreSQL のコマンドラインツールを用意します。`pg_dump --version` で接続元 DB と同じメジャーバージョンを確認してください。以下は PostgreSQL 17 の例です。
2. Supabase の対象プロジェクトで **Connect** を開き、Direct connection の Host、Port、User、Database を確認します。IPv6 で接続できないときは **Session pooler** の 5432 番を使います。User もその画面の値に合わせます。
3. Database Settings から公式 CA 証明書を保存します。保存先には Git 管理外の、本人だけが読める暗号化ドライブ上のフォルダーを用意します。**ダンプ自体は暗号化されません。** メール欄や管理者パスワードのハッシュが含まれます。
4. 次のコマンドを実行します。件数確認と保存で 2 回、DB 所有者のパスワードを入力します。掲示板の管理者パスワードや Supabase の公開キーは使えません。

```powershell
$folder = Read-Host '保存先フォルダーのフルパス'
$dump = Join-Path $folder ("vakkarma-{0}.dump" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
if (Test-Path -LiteralPath $dump) { throw '同名のファイルがあります' }
$source = "host=$(Read-Host 'Host') port=5432 user=$(Read-Host 'User') dbname=$(Read-Host 'Database') sslmode=verify-full"
$ca = Read-Host 'CA 証明書のフルパス'
$oldCa = $env:PGSSLROOTCERT
try {
    $env:PGSSLROOTCERT = (Resolve-Path -LiteralPath $ca -ErrorAction Stop).Path
    psql -X -W -d $source -v ON_ERROR_STOP=1 -c 'SELECT (SELECT count(*) FROM public.threads) AS threads, (SELECT count(*) FROM public.responses) AS responses, (SELECT count(*) FROM public.config) AS config;'
    if ($LASTEXITCODE -ne 0) { throw '保存元の確認に失敗しました' }
    pg_dump -W -d $source -Fc -n public -n app_security --exclude-table-data=app_security.rate_limits -f $dump
    if ($LASTEXITCODE -ne 0) { throw '保存失敗。途中のファイルは使用しないでください' }
    pg_restore --list $dump | Select-String 'TABLE DATA public (threads|responses|config|schema_migrations) '
    if ($LASTEXITCODE -ne 0) { throw 'バックアップの目録を読めません' }
    Get-FileHash -Algorithm SHA256 -LiteralPath $dump | Format-List
} finally {
    $env:PGSSLROOTCERT = $oldCa
}
```

4 つの表名とファイルの保存先が表示されたら、表示された件数、日時と SHA256 の値を記録します。ファイルは別の暗号化媒体にもコピーしてください。目録が読めても復元できるとは限らないので、初回は次の手順まで試します。件数の確認と保存の間に投稿があると、その分だけ件数が変わります。

### 2. 別の空の DB に復元する

次の例では、手元の **隔離した PostgreSQL 17** を使います。ローカル専用のサーバーを起動し、接続先が `127.0.0.1:5432` であることを確認してください。本番への転送ポートや共有サーバーは使いません。復元には自分で作成した信頼できるファイルだけを使います。

```powershell
$dump = Read-Host '復元する .dump ファイルのフルパス'
Get-FileHash -Algorithm SHA256 -LiteralPath $dump -ErrorAction Stop | Format-List
```

保存時の SHA256 と一致したら、同じ PowerShell で続けます。以下で求められるのは手元の PostgreSQL のパスワードです。RLS ポリシーの参照先として、初期状態のサーバーにログイン不可のロールを作ります。ロール作成は最初の 1 回だけです。

```powershell
$local = @('-h', '127.0.0.1', '-p', '5432', '-U', 'postgres')
psql @local -X -d postgres -v ON_ERROR_STOP=1 -c 'CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE vakkarma_app NOLOGIN;'
if ($LASTEXITCODE -ne 0) { throw 'ロールの状態を確認してください' }
```

次のブロックは必ず先頭からまとめて実行します。新規 DB に最初からある空の `public` を取り除き、バックアップの定義で作り直します。**既存の DB で `DROP SCHEMA` を実行しないでください。**テーブル定義も戻るので、先にマイグレーションを実行する必要はありません。

```powershell
$local = @('-h', '127.0.0.1', '-p', '5432', '-U', 'postgres')
$target = 'vakkarma_restore_' + (Get-Date -Format 'yyyyMMdd_HHmmss')
createdb @local -T template0 $target
if ($LASTEXITCODE -ne 0) { throw '空の DB を作成できませんでした' }
psql @local -X -d $target -v ON_ERROR_STOP=1 -c 'DROP SCHEMA public;'
if ($LASTEXITCODE -ne 0) { throw '初期スキーマが空か確認してください' }
pg_restore @local -d $target --single-transaction --no-owner --no-privileges $dump
if ($LASTEXITCODE -ne 0) { throw '復元失敗。エラーを確認してください' }
Write-Output "復元先は $target です"
```

### 3. 復元結果を確認する

同じ PowerShell で実行します。投稿本文やパスワードは表示しません。

```powershell
psql @local -X -d $target -v ON_ERROR_STOP=1 -c @'
SELECT
  (SELECT count(*) FROM public.threads) AS threads,
  (SELECT count(*) FROM public.responses) AS responses,
  (SELECT count(*) FROM public.config) AS config,
  (SELECT count(*) FROM public.responses r
   LEFT JOIN public.threads t ON t.id = r.thread_id
   WHERE t.id IS NULL) AS orphans;
SELECT version FROM public.schema_migrations ORDER BY version;
SELECT count(*) AS rate_limits FROM app_security.rate_limits;
'@
if ($LASTEXITCODE -ne 0) { throw '復元結果を確認できませんでした' }
```

スレッド数とレス数を保存時の記録と照合します。通常は設定が 1 件、親スレッドのないレス（`orphans`）が 0 件、制限カウンターが 0 件です。件数や移行履歴に食い違いがあれば、切り替えを止めて保存日時と接続先を確認してください。

**ここまでで手元にデータが戻ります。本番は切り替わりません。** この例は所有者とアクセス権の再現を省いています。公開前に [運用手順](./docs/security-operations.md) に沿って専用ロール、表・列の権限、RLS、外部キーを確認します。既存のポリシーや制約を重複作成しないでください。書き込みを止めて最終差分を確認し、復旧先で閲覧・投稿・管理者ログインと保守ツールの読み取りを確認してから、Worker の接続先を切り替えます。

### 暗号化済みバックアップを確認する

`public-schema.dump.pgp` と `restore-pgdump-memory.mjs` が一緒に保管されている場合に限り、保存時と同じ Windows ユーザーで、保管フォルダーを PowerShell 7 で開いて実行します。付属の Node.js 用依存関係、復号鍵 `private-key.dpapi`、PostgreSQL ツールが必要です。

```powershell
node .\restore-pgdump-memory.mjs
```

`restoredInMemory` が `true` なら、復号した `public` のデータをメモリ上に復元できています。終了時に消えるため、永続的な復旧には保管先の手順で復号したファイルが必要です。`.pgp` の拡張子を変更するだけでは復元できません。古い `public` のみの保存分には `app_security` が含まれないため、移行履歴を確認して不足分を補います。

## 使い方

VakKarma では、すべての画面がレスポンシブデザインに対応しています。

### トップ画面

![トップ画面](./readme/screenshot3.png)
![トップ画面](./readme/screenshot4.png)

上位のスレッド 30 件の一覧と、先頭スレッド 1 件&上位スレッド 10 件のレスを表示します。
レスポンスの返信フォームやスレッドの新規作成フォームも表示されます。
UI はゼロちゃんねるプラスのものに準拠しています。

### スレッド画面

![スレッド画面](./readme/screenshot5.png)

すべてのスレッドのレスを表示します。また、レスの返信フォームも表示されます。

### 管理者画面

![ログイン画面](./readme/screenshot6.png)

`/admin`にアクセスすると、管理者画面にアクセスできます。
ログイン していない状態では、`/login/admin`にリダイレクトされます。ここでパスワードを入力すると、管理者画面にアクセスできます。
管理者パスワードは導入時に設定してください。

掲示板の名称やローカルルール、名無しの名前を変更できます。

![管理者画面](./readme/screenshot7.png)

また、パスワードの変更も可能です。

![パスワード変更画面](./readme/screenshot8.png)

パスワード変更後は再ログインが必要です。

## その他関連情報

### スレッド作成・レス作成のルール

スレッド作成・レス作成時はどちらもコンテンツの入力が必須です。
ユーザ名は任意ですが、名無しの場合は管理者画面で設定した名前が表示されます。
ユーザ名に`#`を含めることで、`#`以降の文字列がトリップとして表示されます。

### 専ブラ(ChMate)での登録方法

`https://(ホスト)/senbura/`を URL に登録してください。

正常に読み込まれると、以下のように表示されます。

![専ブラ](./readme/senbura1.png)
![専ブラ](./readme/senbura2.png)

## 利用技術

| パッケージ名               | バージョン | 説明                                                                                                                  |
| :------------------------- | :--------- | :-------------------------------------------------------------------------------------------------------------------- |
| `hono`                     | `^4.7.0`   | 軽量ウェブフレームワークで、Express や Koa に似ており、HTTP リクエストとレスポンスを処理。                            |
| `honox`                    | `^0.1.34`  | Hono に基づくメタフレームワークで、Hono と Vite を使用したアプリケーション開発を簡素化。                              |
| `postgres`                 | `^3.4.5`   | Node.js で PostgreSQL データベースとインタラクション。クエリやデータ操作に使用。                                      |
| `neverthrow`               | `^8.1.1`   | Result 型を提供し、エラーを機能的に安全に処理。コードの信頼性と可読性を向上。                                         |
| `uuidv7`                   | `^1.0.2`   | 時間ベースのバージョン 7 UUID を生成。アプリケーション内で一意の識別子を生成。                                        |
| `bcrypt-ts`                | `^6.0.0`   | BCrypt アルゴリズムを使用したパスワードハッシュ化を TypeScript でサポート。パスワードの安全なハッシュ化と検証に使用。 |
| `iconv-lite`               | `^0.6.3`   | 幅広い文字エンコーディングの変換をサポート。テキストデータのエンコーディング変換に使用。                              |
| `encoding-japanese`        | `^2.2.0`   | 日本語文字エンコーディングの変換（例：Shift-JIS と UTF-8）を処理。テキストデータの多言語対応に役立つ。                |
| `tailwindcss`              | `^4.0.5`   | ユーティリティファーストの CSS フレームワーク。迅速かつ一貫したスタイリングに使用。                                   |
| `vite`                     | `^6.1.0`   | モダンウェブアプリケーションのビルドツール。ホットモジュールリプレイスメントと最適化を提供。                          |
| `@tailwindcss/vite`        | `^4.0.5`   | Vite との Tailwind CSS 統合。迅速なスタイリングのためのユーティリティクラスを使用可能。                               |
| `@ts-safeql/eslint-plugin` | `^3.6.6`   | PostgreSQL の生 SQL クエリから TypeScript 型を検証・自動生成する ESLint プラグイン。SQL クエリの型安全性を確保。      |

## ロードマップ

- [x] コンテンツの最大長制限への対応 (medium)
  - `createResponseContent`の非同期関数化  
    高階関数パターンの導入
- [x] パスワード更新機能の実装 (medium)
- [x] レスの範囲を指定するページの追加
- [ ] Config/Env をセットアップするシェルスクリプトの実装
- [ ] 信頼できる IP アドレスを外部から設定できるようにする
- [ ] https に対応するスクリプトの追加
- [ ] NG ワード機能の実装
- [ ] レス検索機能の実装
- [ ] Cloudflare Captcha(turnstile)への対応
- [ ] ログの出力
  - [ ] 適切な粒度がわからないので見直しが必要
- [ ] エラーハンドリングの見直し
  - [ ] エラーと例外の分離
- [ ] テストの記述
  - [x] ドメイン層のテスト
  - [ ] ユースケース層のテスト
  - [ ] リポジトリ層のテスト
- [ ] 複数板を扱う機能の実装(very hard)
- [ ] ログイン機能の実装(very hard)

## License

MIT

## 開発者

- [calloc134](https://github.com/calloc134)

## 本番デプロイ

main へのマージ後、Cloudflare Workers Builds が自動配置します。同じコミットの GitHub Actions と Cloudflare のビルド結果を確認してください。障害時は Cloudflare の管理画面から確認済みの版へ切り戻します。
