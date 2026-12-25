Put extra Caddy sites here as `*.caddy` files, for example a portfolio on the same server. They are git-ignored. A site in another Compose project needs a shared Docker network; add it in a git-ignored `compose.override.yml`:

```yaml
services:
  caddy:
    networks: [default, edge]
networks:
  edge:
    external: true # docker network create edge
```
