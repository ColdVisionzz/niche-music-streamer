# Stock Caddy has no rate limiter; add mholt/caddy-ratelimit.
FROM caddy:2.10-builder AS builder
RUN xcaddy build --with github.com/mholt/caddy-ratelimit

FROM caddy:2.10
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
