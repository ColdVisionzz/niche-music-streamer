# Prints the public Tailscale Funnel address, or the one-time login link.
# Runs inside the tailscale container (busybox sh); started by up.sh / up.cmd:
#   docker compose exec -T tailscale sh -s < scripts/status-remote.sh
# Output is plain ASCII so it renders in the Windows console too.

ts() { tailscale --socket=/tmp/tailscaled.sock "$@"; }
field() { sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p" | head -n 1; }

# tailscaled needs a few seconds after start; wait until it reports Running or a login link.
i=0
while [ $i -lt 30 ]; do
  json=$(ts status --json --peers=false 2>/dev/null)
  state=$(printf '%s' "$json" | field BackendState)
  url=$(printf '%s' "$json" | field AuthURL)
  [ "$state" = Running ] && break
  [ "$state" = NeedsLogin ] && [ -n "$url" ] && break
  sleep 1
  i=$((i + 1))
done

echo
if [ "$state" = NeedsLogin ] && [ -n "$url" ]; then
  echo "  Remote access  needs a one-time Tailscale login. Open this link and approve:"
  echo "    $url"
  echo "  Waiting up to 3 minutes for the login (Ctrl+C to skip; it keeps waiting in the background)..."
  i=0
  while [ $i -lt 180 ] && [ "$state" != Running ]; do
    sleep 2
    i=$((i + 2))
    state=$(ts status --json --peers=false 2>/dev/null | field BackendState)
  done
fi

if [ "$state" != Running ]; then
  echo "  Remote access  not connected yet (Tailscale state: ${state:-unknown})."
  echo "                 After logging in, run the start command again to see the address,"
  echo "                 or check: docker compose logs tailscale"
  exit 0
fi

json=$(ts status --json --peers=false 2>/dev/null)
dns=$(printf '%s' "$json" | field DNSName)
dns=${dns%.}
# "Funnel on" in `funnel status` only reflects local config. Whether the tailnet
# actually allows it shows up as the "funnel" (and "https") node capabilities.
has_cap() { printf '%s' "$json" | grep -q "\"$1\":"; }
if has_cap funnel && has_cap https; then
  echo "  Any network    https://$dns"
  echo "                 (Tailscale Funnel. The very first visit can take ~30 s while the"
  echo "                 HTTPS certificate is issued; right after enabling Funnel, DNS can"
  echo "                 take up to 10 minutes to appear.)"
else
  echo "  Remote access  Tailscale is connected as $dns, but your tailnet does not allow"
  echo "                 Funnel for it yet. In the Tailscale admin console, once:"
  has_cap https || echo "                   - DNS page: enable HTTPS Certificates  https://login.tailscale.com/admin/dns"
  has_cap funnel || {
    echo "                   - Access controls: add this to the policy file  https://login.tailscale.com/admin/acls"
    echo '                       "nodeAttrs": [{"target": ["autogroup:member"], "attr": ["funnel"]}]'
  }
  echo "                 Then run: docker compose restart tailscale   (and the start command again)"
fi

# Surface Tailscale's own health warnings, if any.
ts status 2>/dev/null | sed -n '/^# Health check:/,$p' | sed 's/^#/                /'
