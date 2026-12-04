## build runner
# Pinned to the Node 24 LTS line: `lts` now floats to Node 26 (LTS since
# Oct 2026); discord.js v15 later needs >= 24.17.
FROM node:24-alpine AS build-runner

WORKDIR /tmp/app

# Deterministic install from the lockfile
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY src ./src
COPY nest-cli.json tsconfig.build.json tsconfig.json ./
RUN npm run build

## production runner
FROM node:24-alpine AS prod-runner

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=build-runner /tmp/app/dist ./dist

# Run as the unprivileged user shipped with the node image; it must own
# /app because the logger writes debug.log there
RUN chown node:node /app
USER node

# Start bot
CMD [ "node", "dist/main.js" ]
