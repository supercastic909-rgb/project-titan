# 6. Hosting the online game

One Node.js process serves the game files, the lobby and every match. There is no database and nothing to configure for a first
test. It needs Node 22.18 or newer, or Docker.

## In five steps

1. Rent a small server near your players, with a public address. One dedicated core is plenty for a first test.
2. Copy the project there, then run `npm ci` and `npm run build`. The server needs only `dist` and `package.json` afterwards.
3. Start it: `PORT=8080 node dist/server.js`
4. Point a domain at the server and put a proxy with HTTPS in front. The game also runs without HTTPS, which is fine at home. On the
   internet it should be encrypted, and the game switches to a secure connection by itself when the page is secure.
5. Open the domain. The Play page now shows "Find people online" and private matches.

A complete proxy configuration with [Caddy](https://caddyserver.com), which also gets the certificate:

```
play.your-domain.example {
    reverse_proxy 127.0.0.1:8080
}
```

With that proxy in front, start the server like this, so that it counts players by their real address and cannot be reached
around the proxy:

```bash
HOST=127.0.0.1 PORT=8080 TRUST_PROXY=1 ALLOWED_ORIGINS=https://play.your-domain.example node dist/server.js
```

Let systemd or Docker restart it when it stops. This setup was tested with Caddy 2.11 on one machine: two browsers joined the same
match over an encrypted connection. A public certificate and a public address were not part of the test.

## Docker

```bash
docker build -t titan .
```

```bash
docker run -d --restart unless-stopped -p 127.0.0.1:8080:8080 -e TRUST_PROXY=1 -e ALLOWED_ORIGINS=https://play.your-domain.example titan
```

The image was built and played on here. It is about 360 MB, most of it Node itself, runs without administrator rights and stops within a
second.

## Options

| Variable | Default | Meaning |
|---|---|---|
| `PORT`, `HOST` | 8080, all addresses | Where to listen |
| `MAX_CONNECTIONS` | 400 | People at once, per process |
| `MAX_PER_IP` | 12 | Connections from one address. Raise it for a LAN party or a school |
| `MAX_ROOMS` | 40 | Matches at once. **Set about 12 per core** for ten-player matches |
| `ALLOWED_ORIGINS` | any | Web addresses that may connect, separated by commas |
| `TRUST_PROXY` | 0 | How many proxies of your own stand in front. Wrong values let people dodge the limit per address |
| `METRICS_TOKEN` | none | Password for `/metrics`. Without it only the machine itself may read them |
| `ROOT` | `dist/client` | Folder with the game files |

## Watching it

| Address | Says |
|---|---|
| `/health` | 200 while ticks finish in time, 503 when the server is overloaded. For load balancers and uptime checks |
| `/metrics` | Connections, matches, tick time, dropped ticks, traffic and memory in Prometheus format |

Raise an alarm when `titan_tick_ms` stays above 8, when `titan_ticks_late_total` grows, or when `/health` fails twice.

## Growing

| People at the same time | Setup |
|---|---|
| Up to about 120 | One process, one core |
| Up to about 1,000 | One process per core on a few servers, each with its own address. Send people to a region from a start page |
| More | A small service that knows all servers and gives each player an address. **Not built** |

A process uses one core, so more cores need more processes. Matches live in memory, and **a restart ends all running matches**:
players are told and return to the menu. Update at quiet hours until a "finish matches, then stop" mode exists.

Distance matters more than server power. Above roughly 100 ms round trip a tactical shooter feels unfair, so open one region, near
your testers, and add the next one when people there ask for it.

## Cost

Measured: a full ten-player match needs 4.2 to 5.0% of one core and sends 0.47 GB an hour. Assumed: cores are filled to 60%, network
overhead adds 20%, the average load is a third of the peak, all matches are full, and a rented core is as fast as the one
measured. Change these and the table changes.

| People at peak | Matches | Cores | Traffic a month | Two-core servers at EUR 42.99 |
|---|---|---|---|---|
| 100 | 10 | 1 | 1.4 TB | 1: **EUR 43** |
| 1,000 | 100 | 9 | 14 TB | 5: **EUR 215** |
| 10,000 | 1,000 | 84 | 137 TB | 42: **EUR 1,806** |

The price is what was [reported for a Hetzner CCX13](https://webhosting.today/2026/06/18/hetzners-price-increases-reached-209-the-30-headline-applied-to-a-different-tier/)
after the increase of June 2026, with 20 TB of traffic included in Europe. Check the
[current price](https://www.hetzner.com/cloud/general-purpose) before you decide.

**Traffic decides the bill, not processing.** At the [first-tier list price of about USD 0.09 per GB](https://aws.amazon.com/ec2/pricing/on-demand/)
on a large cloud, 14 TB alone would be about USD 1,200 a month, and 137 TB about USD 12,000 (before volume discounts). Choose a
host that includes traffic.
