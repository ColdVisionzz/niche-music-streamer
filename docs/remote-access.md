# Access from other networks (work, phone data)

On your home network, set `BIND_ADDRESS=0.0.0.0` in `.env` and open `http://<server-LAN-IP>:8080`; by default the ports answer on this computer only. From anywhere else you need HTTPS: the app sends a login token with every request, and over plain HTTP anyone along the route could copy it. **Never forward port 8080 on your router.** Pick one of these.

## Option A: Tailscale Funnel (built in, recommended)

You get a public HTTPS address such as `https://music.your-tailnet.ts.net`. It opens in any browser, so nothing needs installing on the work machine. You don't need a domain or router changes, and it also works if your internet provider puts you behind CGNAT.

Tailscale runs as its own container (`tailscale` in `docker-compose.yml`), so you don't install it on the server. It works the same on Linux and under Docker Desktop on Windows. It is off by default; `COMPOSE_PROFILES=tailscale` in `.env` turns it on.

**One-time setup:**

1. If you don't have one, create a free Tailscale account at <https://login.tailscale.com>.
2. Set `COMPOSE_PROFILES=tailscale` in `.env` and run the start script. On the first start, it prints a login link and waits up to 3 minutes. Open the link and approve the new machine (`music`).
3. Allow Funnel in your tailnet. Many accounts don't allow it by default. The start script tells you if it's missing.
   - **HTTPS certificates:** on the DNS page, <https://login.tailscale.com/admin/dns>, enable HTTPS Certificates.
   - **Funnel permission:** open <https://login.tailscale.com/admin/acls>.
     - Visual editor: go to **Node attributes**, then **Add node attribute**. Set target `autogroup:member` and attribute `funnel`.
     - JSON editor: add this block next to `"grants"` (or `"acls"`), not inside a rule:
       ```jsonc
       "nodeAttrs": [
         { "target": ["autogroup:member"], "attr": ["funnel"] },
       ],
       ```
   - Then run `docker compose restart tailscale`.
4. Run the start script again. The summary now shows `Any network  https://music.<tailnet>.ts.net`. Right after you allow Funnel, the address can take up to 10 minutes to appear in public DNS.

`tailscale funnel status` can say "Funnel on" even when the tailnet doesn't allow it. The start script checks the actual permission instead.

The very first visit can take about 30 seconds while Tailscale issues the HTTPS certificate.

- **Login is stored** in `./data/tailscale`, so it survives restarts and moves with the folder. To skip the login link, for example on a headless server, put an auth key in `TS_AUTHKEY`.
- **Turn public access off for now:** `docker compose stop tailscale`. The next start turns it back on.
- **Turn it off for good:** empty `COMPOSE_PROFILES` in `.env`, then run `docker compose down --remove-orphans` and the start script.
- **Remove the machine from your tailnet:** delete it in the admin console's Machines page, and delete `./data/tailscale/*`.
- **Settings:** leave `SITE_ADDRESS=:80` as it is. Tailscale handles HTTPS and forwards to Caddy inside Docker.

With Funnel, every visitor reaches Caddy through the Tailscale container, which replaces `X-Forwarded-For` with the visitor's real address. Funnel connects to a separate Caddy listener, `:8081`, which is not published to the host and is the only one that trusts that header. So the rate limits stay per visitor: a stranger hammering the sign-in page blocks only themselves.

## Option B: your own domain, with Caddy's automatic HTTPS

Use this if you have a domain, or a free dynamic-DNS name such as DuckDNS, and can forward ports on your router.

1. Point the name (for example `music.example.com`) at your home's public IP. If that IP changes, use a dynamic-DNS updater.
2. On the router, forward TCP **80** and **443** to the home server.
3. In `.env`, set:
   ```
   SITE_ADDRESS=music.example.com
   HTTP_PORT=80
   HTTPS_PORT=443
   BIND_ADDRESS=0.0.0.0
   ```
4. Run `./up.sh /path/to/music` again. Caddy gets a Let's Encrypt certificate on the first request and renews it automatically. Plain HTTP redirects to HTTPS.

Port forwarding does not work behind CGNAT. One sign is that the WAN IP shown in your router differs from what `curl ifconfig.me` reports. In that case, use Option A.

## Either way

- **Password:** the sign-in page is now reachable from the internet. Use a long, unique password for your Navidrome account.
- **Work computers:** don't tick "Stay signed in" on a shared or managed work computer. Without it, the session ends when the tab closes.
- **Starting after a reboot:** the containers restart by themselves (`restart: unless-stopped`) as long as Docker starts at boot. On Linux, run `sudo systemctl enable docker`.
- **Blocked at work:** some company networks block unfamiliar domains, `*.ts.net` included. If the page won't load from work but loads on your phone's mobile data, the work network is blocking it.
