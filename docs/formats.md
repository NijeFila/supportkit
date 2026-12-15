# Input formats

SupportKit reads logs line by line from a stream and never holds a whole file in memory, with one exception: a HAR file is a single JSON document and is parsed as a whole (up to 400 MB by default).

## Detection

The first 200 non-blank lines are tried against every format. A format wins when it parses at least 60% of them; when several do, the one that parses the most lines wins, and on a tie the more specific layout wins (for example `vhost_combined` over `combined`). When nothing reaches 60%, the input is refused with a message rather than analysed as the closest guess.

You can name the format yourself (`--input-format combined`, or the _Format_ menu in the browser). A chosen format must still parse at least 10% of the sample, so a wrong choice fails quickly instead of producing an empty analysis.

HAR files are recognised by the `.har` extension or, under any other name, by their first bytes: a JSON document that opens with a `log` object. `--input-format har` forces it.

Every result records which format was used, whether it was detected or chosen, and how well it matched.

## Access logs

| Id               | Format                                                    | Notes                                                                                                                 |
| ---------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `combined`       | Combined Log Format (Apache `combined`, nginx `combined`) |                                                                                                                       |
| `nginx-main`     | nginx `main`                                              | `combined` plus `"$http_x_forwarded_for"`                                                                             |
| `vhost-combined` | Apache `vhost_combined`                                   | Leading `host:port`                                                                                                   |
| `common`         | Common Log Format                                         | No referrer or user agent, so no crawler or browser analysis                                                          |
| `json`           | JSON lines                                                | Caddy, Traefik, Elastic Common Schema, pino-http and nginx `escape=json` are recognised; other layouts need a mapping |
| `w3c`            | W3C extended log (IIS, Amazon CloudFront)                 | Columns come from the file's `#Fields:` line; see below                                                               |

All presets accept extra fields after the standard ones. Common nginx timing suffixes are read: `rt=` or `request_time=` becomes the response time and `urt=` or `upstream_response_time=` the upstream time (both in seconds); `uct=`, `uht=`, `ua=`, `us=` and `cs=` are recognised and ignored. Anything else is counted as an unmapped tail and reported, with an example, so you can describe it with `--log-pattern`.

### Custom layouts

Pass the exact `LogFormat` or `log_format` string from your server configuration:

```sh
supportkit logs access.log --log-pattern '%h %l %u %t "%r" %>s %O "%{Referer}i" "%{User-Agent}i" %D'
supportkit logs access.log --log-pattern '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent $request_time'
```

Apache directives understood: `%h %a %l %u %t %{format}t %r %m %U %q %H %>s %s %b %B %O %I %D %T %{ms}T %{us}T %v %V %p %{Header}i` and `%{Name}e/n/o` (read and ignored). nginx variables understood: `$remote_addr $realip_remote_addr $remote_user $time_local $time_iso8601 $msec $request $request_method $request_uri $uri $document_uri $args $query_string $server_protocol $status $body_bytes_sent $bytes_sent $http_referer $http_user_agent $http_x_forwarded_for $host $http_host $server_name $request_time $upstream_response_time`. Other `$variables` are accepted and ignored.

Durations get a unit only from the directive that defines it: `%D` is microseconds, `%T` seconds, `$request_time` seconds with millisecond resolution.

### JSON field mapping

When a JSON log is not one of the recognised layouts, SupportKit looks for common key names (`status`, `method`, `url`, `remote_ip`, `user_agent`, `time` and similar, including nested keys). Durations are never guessed: a key called `duration` without a documented unit is reported as ambiguous and left out. Map fields explicitly:

```sh
supportkit logs app.json.log --map time=ts --map status=res.code --map duration=timing.total:ms
```

Mapping names: `time`, `client`, `user`, `method`, `path`/`url`/`target`, `protocol`, `status`, `bytes`, `referer`, `ua`/`user-agent`, `host`, `duration`, `upstream`, `xff`, `level`, `message`. Units: `s`, `ms`, `us`, `ns`. Paths use dots for nesting.

Epoch timestamps are read as seconds, milliseconds, microseconds or nanoseconds according to their magnitude.

### W3C extended logs (IIS, CloudFront)

These files name their own columns in a `#Fields:` line, and the parser is built from the first one it finds. Lines starting with `#` are skipped, including the directives IIS repeats after a restart. A line with a different number of columns is counted as unreadable, so a restart with other fields shows up as a drop in coverage rather than as shifted values.

- Times are UTC, as the format requires.
- `time-taken` is in milliseconds in IIS and in seconds in CloudFront and the W3C definition. IIS is recognised by its `#Software:` line or by fields only IIS writes (`s-sitename`, `sc-substatus`, `sc-win32-status`); CloudFront by its `x-edge-` fields. A log that is neither is read as seconds.
- `sc-bytes` includes the response headers, and the report says so.
- CloudFront logs its own domain in `cs(Host)`; the host the visitor asked for (`x-host-header`) is used instead. User agents are decoded (`+` for spaces in IIS, percent-encoding in CloudFront). CloudFront's status `000`, for a viewer who left before the response, counts as a request without a status.

## Error and application logs

| Id             | Format                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `nginx-error`  | nginx error log (`2026/03/10 14:02:11 [error] 1201#1201: *5 ...`), including the `client:`, `request:`, `upstream:` and `host:` fields |
| `apache-error` | Apache 2.2 and 2.4 error log, with module, process, client and `AH` codes                                                              |
| `php`          | PHP error log and PHP-FPM log, including multi-line stack traces                                                                       |
| `app-text`     | Timestamped application logs: Laravel/Monolog, Rails, logback and log4j, Python `logging`, Go `log`                                    |
| `json`         | JSON lines from pino, bunyan, Elastic Common Schema, journald exports and Monolog's JSON formatter                                     |

Lines that continue an entry (stack traces, wrapped messages) are attached to the entry before them, up to 200 lines per entry.

## Time zones

Each timestamp is one of:

- **with an offset** (`+0100`, `Z`, `2026-03-10T14:00:00+01:00`): converted to an exact instant;
- **with a zone name** (`Europe/Belgrade`, from some application logs): converted with the time zone rules built into the browser or Node.js;
- **without a zone** (nginx error logs, many PHP and application logs): kept as the wall-clock time that was written, and labelled as such.

Without a zone, times are not converted, are not called UTC, and are not compared with logs that have a zone: a report that combines both says why it did not correlate them. If you know the server's zone, pass `--timezone Europe/Belgrade` (or `+01:00`) and the result states that the zone was assumed.

When one log contains several offsets, such as both sides of a daylight-saving change or two servers in one file, all of them are listed.

## Compression and encodings

gzip is detected from its first bytes, not the file name, and concatenated gzip members (as produced by `cat access.log.1.gz access.log.2.gz`) are read in sequence. A gzip file that ends early is analysed up to the point where it stops, and the result says it was cut off. zip, bzip2, xz and zstd are recognised and refused with a message; decompress them first.

Text is read as UTF-8, or as UTF-16 when it starts with a byte-order mark. Invalid UTF-8 sequences are replaced and counted.

## Limits

These protect against oversized and malicious inputs. The command line can raise them (`supportkit --help`, _Limits_); the browser uses smaller ones on devices with 4 GB of memory or less.

| Limit                                                  | Default | Low-memory devices |
| ------------------------------------------------------ | ------: | -----------------: |
| Decompressed size of one input                         |  32 GiB |              4 GiB |
| Compression ratio (checked after 16 MiB of output)     | 300 : 1 |            300 : 1 |
| Line length (longer lines are counted and skipped)     |  64 KiB |             64 KiB |
| Lines in one multi-line entry                          |     200 |                200 |
| Entries per ranked table (paths, clients, user agents) |   5,000 |              1,500 |
| Error groups                                           |   2,000 |                500 |
| Time buckets per timeline                              |   1,500 |                800 |
| HAR file size                                          | 400 MiB |            120 MiB |
| HAR entries listed individually                        |  50,000 |             15,000 |

A compression ratio above the limit stops the analysis as a likely decompression bomb. Ranked tables beyond their capacity keep the busiest entries, and the result says the counts are approximate and by how much they may be low.
