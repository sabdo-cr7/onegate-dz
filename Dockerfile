FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
RUN npm ci && npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/packages ./packages
RUN npm ci --omit=dev --ignore-scripts
EXPOSE 4600
USER node
CMD ["node", "packages/server/dist/bin.js"]
