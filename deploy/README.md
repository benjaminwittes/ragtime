# Serving the RAGtime app

The runbook for the box that serves the single-page app. It replaces GitHub Pages,
which cannot send a response header, cannot return a deep link as anything but a
404, and cannot cache a content-hashed asset for longer than ten minutes.

Nothing here is secret. The deploy key lives in repository secrets; the box holds
no application credentials at all, because the app is static and every credential
it uses is the Worker's.

## The shape of the box

| Piece | Where |
|---|---|
| VM | Hetzner `cpx11` (2 vCPU / 2 GB), Ubuntu 24.04, **Ashburn** |
| TLS edge | Caddy from its own apt repository, config at `/etc/caddy/Caddyfile` |
| Site root | `/srv/ragtime-app/current` → a symlink into `releases/<commit-sha>/` |
| Deploy account | unprivileged, owns `/srv/ragtime-app`, no sudo |
| Firewall | Hetzner cloud firewall, inbound 22 / 80 / 443 only |

**Ashburn, not a European region.** The readership is US. GitHub Pages serves them
from a US edge today, and a European box would add roughly 90–110 ms per round trip
to a cold app boot that makes several. Note `cx` server types are EU-only, so a US
box is `cpx` or `ccx`.

**Its own box.** It does not share with anything else. A public surface and an
internal one have different audiences and different blast radius, and a shared
Caddy couples their uptime for the sake of a few euros a month.

## One-time setup

```bash
# 1. Provision (firewall first, so the box is never briefly open).
hcloud firewall create --name ragtime-app-fw
for p in 22 80 443; do
  hcloud firewall add-rule ragtime-app-fw --direction in --protocol tcp --port $p \
    --source-ips 0.0.0.0/0 --source-ips ::/0
done
hcloud server create --name ragtime-app-01 --type cpx11 --image ubuntu-24.04 \
  --location ash --firewall ragtime-app-fw --ssh-key <your-key>

# 2. On the box: the deploy account and the tree it owns.
adduser --disabled-password --gecos "" deploy
install -d -o deploy -g deploy /srv/ragtime-app /srv/ragtime-app/releases
install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
# put the deploy key's PUBLIC half in /home/deploy/.ssh/authorized_keys

# 3. Caddy, from its own repository rather than the distribution's.
apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
  | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
  | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt install -y caddy

# 4. Configuration. SITE_HOST is the only thing that differs between staging
#    and production; API_ORIGIN moves when the API leaves workers.dev.
cat >/etc/default/caddy <<'EOF'
SITE_HOST=ragtime-app.lawfaremedia.org
API_ORIGIN=https://ragtimeproxy.benjamin-wittes.workers.dev
EOF
cp deploy/Caddyfile /etc/caddy/Caddyfile
systemctl restart caddy
```

Caddy gets its certificate over HTTP-01, which works because the DNS record is
grey cloud. **If the record is ever proxied, HTTP-01 stops working** — behind a
proxy Caddy needs DNS-01 or a Cloudflare Origin CA certificate instead. Decide
that before flipping the cloud, not after.

## DNS, and the order that keeps a way back

Prove the box under a real certificate on a second hostname first.
`ragtime.lawfaremedia.org` keeps pointing at GitHub Pages until it passes.

The box is the replacement; the second hostname is not. It exists only so the
certificate, the headers and the routing can be checked before the live name
moves, and it is **deleted at cutover** — see the warning below.

1. `A ragtime-app.lawfaremedia.org → <box ip>`, **DNS only / grey cloud**.
2. Deploy, then check the box on that hostname: headers present, a deep link
   returns 200, `/assets/*` is immutable, `/legacy.html` still resolves.
3. Lower the TTL on `ragtime.lawfaremedia.org` well ahead of the move.
4. Repoint `ragtime.lawfaremedia.org` from `CNAME benjaminwittes.github.io` to
   `A <box ip>`, grey cloud.
5. **Delete the `ragtime-app` record.** Not tidiness. If the live name is ever
   orange-clouded, a second grey-clouded record on the same box publishes the
   origin address, and anyone who reaches the origin directly has bypassed the
   proxy completely. Leaving it is how people come to believe they are behind a
   CDN when they are not.

Record annotations: this zone tags rather than comments — the other RAGtime
records carry `cf_tags=ragtime`, so these should too. A comment should answer
what a stranger asks on finding a record they did not create: what is at the
other end, why the cloud is set as it is, and where the runbook lives. Cloudflare
caps comments at 100 characters, and zone exports get shared, so nothing
sensitive goes in one.

**Do not delete the GitHub Pages site.** Rollback is repointing that record back
at `benjaminwittes.github.io`, and it only works while Pages is still publishing.

## Deploying

`.github/workflows/deploy-app.yml` builds and ships on every push to `main` that
touches the app. It is inert until `DEPLOY_ENABLED` is set, so it can merge long
before the box exists.

| Setting | Kind | Value |
|---|---|---|
| `DEPLOY_ENABLED` | variable | `true` to arm it |
| `DEPLOY_HOST` | variable | the hostname |
| `DEPLOY_USER` | variable | `deploy` |
| `DEPLOY_KNOWN_HOSTS` | variable | output of `ssh-keyscan <host>` |
| `DEPLOY_SSH_KEY` | **secret** | private half of the deploy key |

The host key is pinned deliberately. Never swap it for
`StrictHostKeyChecking=no`.

Each deploy lands in `releases/<commit-sha>/` and then moves the `current`
symlink, so the swap is atomic and no visitor sees a half-copied tree. The five
most recent releases are kept.

## Staging

A second site on the same box: `staging.ragtime.lawfaremedia.org`, serving the
`staging` branch built against the staging Worker (`ragtimeproxy-staging`,
ragtime-worker `DEPLOY.md` → *Staging*). It is where a new look or feature is
shown before it is merged to `main`. It sits behind the Google sign-in gate
(below) and sends `X-Robots-Tag: noindex`.

Two things it is not. **It is not a second accounts database:** the app's
sign-in default is the accounts project, and the staging Worker verifies tokens
from that same project, so signing in on staging signs in to your real
account. **It is not a second box:** it shares Caddy, the deploy account and
the host key with production. `deploy/staging.caddy` imports the same
`ragtime_site` snippet as production, so headers, policy and routing cannot
drift between them.

### Setting it up, once

```bash
# 1. DNS (Cloudflare): A staging.ragtime.lawfaremedia.org → <box ip>, DNS only
#    (grey cloud), tag cf_tags=ragtime. Grey for the same HTTP-01 reason as above.

# 2. On the box: the release tree, owned by the deploy account.
install -d -o deploy -g deploy /srv/ragtime-staging /srv/ragtime-staging/releases

# 3. On the box: the two variables. The gate (next section) must be installed
#    before the reload in step 4, or every staging request is a 502.
cat >>/etc/default/caddy <<'VARS'
STAGING_HOST=staging.ragtime.lawfaremedia.org
STAGING_API_ORIGIN=https://ragtimeproxy-staging.lawfare-media.workers.dev
VARS

# 4. On the box: both Caddy files from this repo, validated, then reloaded.
cp deploy/Caddyfile /etc/caddy/Caddyfile
cp deploy/staging.caddy /etc/caddy/staging.caddy
set -a; . /etc/default/caddy; set +a
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy
```

5. In the repository: `gh variable set STAGING_HOST --body staging.ragtime.lawfaremedia.org`,
   then `gh variable set STAGING_DEPLOY_ENABLED --body true`. Push to `staging`
   (or run **Deploy Staging** by hand) and the workflow ships it.
6. In the accounts project's Auth settings, add
   `https://staging.ragtime.lawfaremedia.org/**` to the redirect URL allowlist,
   or a magic link sent from staging lands on production.

Without `/etc/caddy/staging.caddy` installed, the production `Caddyfile` loads
alone: the import at its end is a glob, and a glob that matches nothing is a
warning, not an error. To take staging down, delete that file, reload Caddy and
delete the DNS record.

### The Google sign-in gate

Staging and the playground (a second site on this box, configured from its own
repository) sit behind Google sign-in. Anyone with a `@lawfaremedia.org` Google
account gets in. So does any address listed, one per line, in
`/etc/oauth2-proxy/emails.txt` on the box. That file is kept out of this
repository because it names people. Edits take effect without a restart.

It is [oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/) on
`127.0.0.1:4180`, which Caddy asks about each request (`forward_auth`, in the
`google_gate` snippet in `Caddyfile`). The files are in `deploy/gate/`. Each site
keeps its own cookie for 7 days, so a person signs in once per site. The cookie
is not set on the parent domain, because the parent domain is production.

Set it up once:

1. In Google Cloud, in the project that holds the accounts project's Google
   sign-in, create an OAuth client of type *Web application*. Add these two
   authorized redirect URIs:
   `https://staging.ragtime.lawfaremedia.org/oauth2/callback` and
   `https://playground.ragtime.lawfaremedia.org/oauth2/callback`.
2. On the box, as root, from a checkout of this repository:
   `bash deploy/gate/install.sh`. It installs the pinned binary, after it
   checks the checksum. It also installs the config, the systemd unit and an
   empty `emails.txt`.
3. Write `/etc/oauth2-proxy/oauth2-proxy.env` (mode 600, owner root) with three
   lines: `OAUTH2_PROXY_CLIENT_ID=`, `OAUTH2_PROXY_CLIENT_SECRET=` and
   `OAUTH2_PROXY_COOKIE_SECRET=`. The cookie secret is 32 random bytes:
   `openssl rand -base64 32 | tr -- '+/' '-_'`. Then run
   `systemctl enable --now oauth2-proxy`. The command
   `curl -s 127.0.0.1:4180/ping` must answer `OK`.
4. Install the Caddy files and reload, as in step 4 above.

Check it from anywhere:
`curl -sI https://staging.ragtime.lawfaremedia.org/ | grep -i location` must
point at `/oauth2/sign_in`. Afterwards, `STAGING_USER` and
`STAGING_PASSWORD_HASH` can be removed from `/etc/default/caddy`.

To upgrade oauth2-proxy, change `VERSION` and both checksums in `install.sh`,
then run it again. If the gate is down, staging answers 502. If you need to
take staging off the gate in an emergency, put a `basic_auth` block back in
place of `import google_gate` and reload.

### Using it

The `staging` branch is the staging site. Put work on it by merging or
force-pushing a feature branch into it; it is a display branch and nothing
merges *from* it. `main` is still the only route to production.

Rollback is the same as production's, under `/srv/ragtime-staging`.

## Rolling back

```bash
ls -1dt /srv/ragtime-app/releases/*/          # newest first
ln -sfn /srv/ragtime-app/releases/<sha> /srv/ragtime-app/current.tmp
mv -Tf /srv/ragtime-app/current.tmp /srv/ragtime-app/current
```

No rebuild, no CI run, no Caddy restart. If the box itself is the problem, the
bigger rollback is the DNS record.

## Checking what is actually live

```bash
curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/oauth/consent   # 200, not 404
curl -sSI https://<host>/ | grep -iE 'strict-transport|content-security|x-frame|cache-control'
curl -sSI https://<host>/assets/<hashed>.js | grep -i cache-control      # immutable

# Does the policy this box serves cover the pages this box serves? Per path,
# read off each page's own bytes. No browser, no dependencies.
node deploy/check-csp.mjs https://<host>
```

## The content policy, and why most of it is not enforced yet

`frame-ancestors 'none'` ships **enforced**, on its own header. It is the control
the OAuth consent page needs — a consent screen inside someone else's iframe
takes a grant from a user who cannot see what they granted — and it cannot break a
page nothing legitimately frames. `X-Frame-Options: DENY` covers older clients.

The rest of the policy ships as `Content-Security-Policy-Report-Only`. A policy
derived by reading the source and shipped enforced is how a working app goes
blank. Promote it on `deploy/check-csp.mjs` being green, then drop the
single-directive header.

**There are two report-only policies, split on a path matcher, because
`/legacy.html` cannot meet the SPA's.** The deploy copies the root `index.html`
there, and that file loads supabase-js from a CDN, keeps its whole program in one
inline `<script>`, carries 58 inline event handlers and pulls the Lawfare logo
from a third party. Letting the legacy page relax the site-wide policy would cost
the SPA the strict one it actually meets, so the looser rules are scoped to that
one path. None of this is visible from `/`, which is why the checker asks per
path rather than once.

**`/csp-report` is a sink, not a collector.** Caddy does not log request bodies,
so the access log records that a report arrived and for which page, never which
directive was violated. It answers *is anything firing in the field*. The
checker answers *what broke*, and that is the question that gates promotion.

Two notes for whoever promotes it. `style-src` needs `'unsafe-inline'` because
React `style={{...}}` props are inline style attributes; removing it means
removing those from the app. Stripe needs no allowance at all — checkout is a
top-level redirect, not embedded Stripe.js.

Self-hosting the two web fonts would let `style-src` and `font-src` drop their
Google origins, and would stop a third party seeing the IP of every visitor to a
Lawfare research tool. Worth doing before the policy is enforced.
