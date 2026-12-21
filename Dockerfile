# Build: compiles TypeScript with the dev dependencies
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Runtime: production dependencies and dist/ only, run as the unprivileged `node` user.
# Alpine's busybox provides the `wget` used by the healthcheck (EpiceaInfra).
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY docker-entrypoint.sh ./docker-entrypoint.sh
# Files stay owned by root: the app only reads them
RUN chmod 755 ./docker-entrypoint.sh
USER node
EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
