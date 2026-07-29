# syntax=docker/dockerfile:1.7
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json eslint.config.mjs .prettierrc.json ./
COPY server/package.json server/tsconfig.json server/tsconfig.build.json server/vitest.config.ts ./server/
COPY web/package.json web/tsconfig.json web/vite.config.ts web/playwright.config.ts web/index.html ./web/
RUN npm ci
COPY server/src ./server/src
COPY server/vendor ./server/vendor
COPY web/src ./web/src
COPY web/public ./web/public
RUN npm run build

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=6688 \
    DATA_DIR=/app/data \
    WECHAT_API_BASE_URL=https://wechat.lifenghua.cn \
    PYTHONIOENCODING=utf-8
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-markdown fonts-noto-cjk ca-certificates tini gosu \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/vendor ./server/vendor
COPY --from=build /app/web/dist ./web/dist
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh \
    && mkdir -p /app/data && chown -R node:node /app/data
EXPOSE 6688
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=5 CMD node -e "fetch('http://127.0.0.1:6688/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
