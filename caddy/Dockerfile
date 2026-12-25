# Stock Caddy has no rate limiter; add mholt/caddy-ratelimit.
FROM caddy:2.11.9-builder AS builder
RUN xcaddy build --with github.com/mholt/caddy-ratelimit@5625512f24f6f59d6f64fb3aafe5eecff0b286db

FROM caddy:2.11.9
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
