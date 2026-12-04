# Crawler verification

Anyone can send `User-Agent: Googlebot`. SupportKit therefore keeps two questions apart: which crawler a request _claims_ to be, and whether its address belongs to that crawler's operator.

## The registry

`packages/core/src/crawlers/registry.ts` lists 107 crawlers and fetchers (registry version 2026-12-04), each with its operator, purpose, the User-Agent token it documents, a link to that documentation and how it can be verified:

| Category                       | Crawlers |
| ------------------------------ | -------: |
| Search engines                 |       21 |
| AI search                      |        8 |
| AI training                    |        6 |
| AI fetches on behalf of a user |       10 |
| Advertising                    |       12 |
| Social previews                |       11 |
| SEO tools                      |        7 |
| Archives                       |        2 |
| Monitoring                     |        2 |
| Other                          |       28 |

Entries are taken from each operator's own documentation; where an operator no longer documents a crawler it is removed rather than kept from memory. Tokens are matched case-insensitively, longest first, so `Googlebot-Image` is not counted as `Googlebot`.

## Identity

Every request with a registry User-Agent gets one of three identities:

- **Verified:** the address is inside a range the operator publishes for that crawler.
- **Outside published ranges:** the operator publishes ranges and the address is not in them. Most often someone else using the crawler's name.
- **Declared only:** nothing could be checked. The reason is recorded: the operator publishes no ranges (`no-dataset`), the log has no address (`no-ip`), the address is private, usually a proxy or load balancer in front of the server (`private-ip`), or no range data was loaded (`ranges-not-loaded`).

Other automated clients are kept apart from crawlers: tools and libraries (`curl`, `python-requests`), vulnerability scanners, uptime monitors, and agents that call themselves bots but are not in the registry.

## Range data

25 official range files from Google (five lists), Microsoft, OpenAI (four), Anthropic (two), Apple, Perplexity (two), DuckDuckGo (two), Amazon (three), Common Crawl, Mistral (two), Ahrefs and UptimeRobot cover 62 registry entries. They are fetched with `scripts/update-crawler-datasets.mjs` and bundled as a snapshot with the date of each download and a SHA-256 of what was downloaded; `supportkit ranges` prints them.

Verification is an offline lookup (binary search over merged ranges, IPv4 and IPv6). Ranges change: every crawler result states the date of the data it used. `supportkit ranges --update` downloads fresh copies into a local cache, which later runs prefer over the bundled snapshot. The browser app always uses the bundled snapshot.

## DNS verification

26 crawlers publish no ranges and document forward-confirmed reverse DNS instead, among them Yandex and Baidu crawlers, PetalBot, Pinterestbot and several Bing preview agents: the address must resolve to a host name in the operator's domain, and that name must resolve back to the same address. SupportKit does this only when asked:

```sh
supportkit verify-dns access.log --yes --max-lookups 50
```

The command sends at most `--max-lookups` reverse and forward queries, four at a time, to the resolver configured on your machine, which therefore sees those addresses. Without `--yes` it explains this and stops. The browser app never sends DNS queries.

## What crawler numbers do not mean

Crawler requests show that a crawler fetched pages and what it got back. They do not show search rankings, whether an AI system cites or recommends a site, or how often. SupportKit has no visibility or "AI SEO" score, and the reports repeat this next to the crawler tables.

Problems that do matter for crawling, and that the findings point out: `robots.txt` answering 5xx or 429 (Google stops crawling for 12 hours, then may use a cached copy for up to 30 days), sitemaps returning errors, and search crawlers receiving a high share of errors.
