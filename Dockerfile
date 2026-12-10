# syntax=docker/dockerfile:1

FROM node:25-alpine AS build
WORKDIR /src
COPY build.mjs ./
COPY src ./src
COPY scripts ./scripts
RUN node build.mjs

FROM nginx:1.30-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
