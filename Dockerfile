FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY next.config.mjs postcss.config.mjs next-env.d.ts tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/next.config.mjs /app/package.json ./
COPY scripts ./scripts
COPY src/lib/encryption.mjs ./src/lib/encryption.mjs
COPY timeline-release/ ./timeline-release/
CMD ["npm", "start"]
