FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY core ./core
COPY cards ./cards
COPY web/locale.js web/translations.js ./web/
RUN npm run build

FROM node:24-alpine
WORKDIR /app
COPY config.yaml ./
COPY *.mjs ./
COPY web ./web
COPY custom_components ./custom_components
COPY --from=build /app/core.mjs ./
COPY --from=build /app/node_modules/yaml ./node_modules/yaml
COPY --from=build /app/web/heating-manager.js ./web/
CMD ["node", "server.mjs"]
