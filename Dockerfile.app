# reference: https://pnpm.io/ja/docker
FROM node:22 AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable
COPY . /app
WORKDIR /app

FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --prod --frozen-lockfile

FROM base AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm run build:bun

# 実行ステージ
FROM oven/bun:1.5.0

WORKDIR /dist

# ビルドステージから必要なファイルだけコピー
COPY --from=build /app/dist /dist
COPY --from=prod-deps /app/node_modules /dist/node_modules
COPY --from=build /app/scripts/set-admin-password.mjs /dist/scripts/set-admin-password.mjs

# アプリケーションの実行
CMD ["./index.js"]