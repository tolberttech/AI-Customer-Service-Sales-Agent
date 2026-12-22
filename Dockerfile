FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY . .
RUN npm run build

# One image runs the web server, the worker and migrations; docker-compose.yml shows each command.
FROM node:22-bookworm
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app ./
RUN mkdir -p /data/storage && chown -R node:node /data
ENV STORAGE_DIR=/data/storage
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000"]
