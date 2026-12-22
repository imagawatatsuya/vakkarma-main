<div align="center">
  <img src="./public/favicon.svg" width="100" height="80" />
  <h1>VakKarma</h1>
  <img src="./readme/screenshot1.png" />
  <p>2ちゃんねる風のスレッドフロート型BBS</p>
</div>

## 概要

VakKarma は、2 ちゃんねる風のスレッドフロート型 BBS です。  
ゼロちゃんねるプラスを参考に開発されました。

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
