FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN mkdir -p public && npm run build

FROM node:24-alpine
WORKDIR /app
# For the Doctarr. After changing the version, run scripts/doctarr/check-permissions.mjs in its container.
# The package picks its musl build in a postinstall step. /state is a volume any PUID must be able to write.
# npm's download cache would only make the image bigger: nothing installs after this.
RUN apk add --no-cache bash && npm install -g @anthropic-ai/claude-code@2.1.358 && claude --version && mkdir -m 1777 /state && rm -rf /root/.npm
ARG ARRMY_VERSION=dev
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 ARRMY_VERSION=$ARRMY_VERSION
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY scripts ./scripts
COPY monitoring ./monitoring
RUN chmod +x scripts/doctarr/bin/*
USER node
EXPOSE 3000
# Node gives the first address of a site 250 ms to connect, then tries the IPv6 one, which the container cannot reach: a slow connect failed outright
CMD ["node", "--network-family-autoselection-attempt-timeout=2000", "server.js"]
