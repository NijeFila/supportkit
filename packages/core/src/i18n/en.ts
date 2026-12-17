import type { Catalog } from './types.js';

const n = (v: unknown) => Number(v);

export const en: Catalog = {
  findings: {
    'access.server-errors': (p, f) => ({
      title: 'Server errors (5xx)',
      observed: `${f.n(n(p.count))} of ${f.n(n(p.total))} requests (${f.pct(n(p.share))}) ended with a 5xx status.`,
      causes: [
        'Application exceptions or fatal errors',
        'An upstream service (PHP-FPM, application server, database) unavailable or too slow',
        'Resource limits reached during traffic peaks',
      ],
      checks: [
        'Compare the paths below with the error log for the same time range',
        'Check whether the errors cluster in time or are spread evenly',
        'Look at the exact status codes: 500, 502, 503 and 504 point to different layers',
      ],
    }),
    'access.failing-paths': (p, f) => ({
      title: n(p.paths) === 1 ? 'A path that fails often' : 'Paths that fail often',
      observed: `${f.count(n(p.paths), { one: 'path', other: 'paths' })} returned a 5xx status for at least a fifth of requests (${f.count(n(p.count), { one: 'error', other: 'errors' })} in total). The share for each path is listed below.`,
      causes: [
        'A code path that throws for some inputs (a form, a payment step, an API call)',
        'A dependency used only by this endpoint (payment provider, search service, queue) failing or timing out',
        'A recent change that affected only this route',
      ],
      checks: [
        'Look up the same paths in the application or PHP error log for the same period',
        'Check when the failures started, for example with --split at a deploy time',
        'Reproduce the request yourself and compare a failing and a succeeding case',
      ],
    }),
    'access.server-error-spike': (p, f) => ({
      title: 'Burst of server errors',
      observed: `Server errors rose sharply in ${f.count(n(p.spikes), { one: 'time window', other: 'time windows' })}, peaking at ${f.n(n(p.peak))} per ${f.n(n(p.bucketMinutes))}-minute interval.`,
      causes: [
        'A deployment or configuration change',
        'A dependency outage',
        'A traffic surge exceeding capacity',
      ],
      checks: [
        'Note what changed shortly before the first window (deploys, cron jobs, certificate renewals, provider maintenance)',
        'Open the error log for the same window',
        'Compare the window with the hour before it',
      ],
    }),
    'access.gateway-errors': (p, f) => ({
      title: 'Gateway errors (502/504)',
      observed: `${f.n(n(p.s502))} responses were 502 Bad Gateway and ${f.n(n(p.s504))} were 504 Gateway Timeout.`,
      causes: [
        'The web server could not reach the application backend (PHP-FPM, Node, upstream proxy)',
        'The backend took longer than the proxy timeout',
        'The backend crashed or restarted',
      ],
      checks: [
        'Look for "upstream" messages in the web-server error log',
        'Check backend process limits (pm.max_children, worker counts) and restarts',
        'Compare durations of the affected paths with the proxy timeout',
      ],
    }),
    'access.service-unavailable': (p, f) => ({
      title: 'Service unavailable (503)',
      observed: `${f.n(n(p.count))} responses were 503 Service Unavailable.`,
      causes: [
        'Maintenance mode',
        'Overload protection or rate limiting answering with 503',
        'No healthy backend behind a load balancer',
      ],
      checks: [
        'Check whether the application was in maintenance mode at those times',
        'Look for rate-limiting rules that respond with 503',
        'Compare with the error log for the same period',
      ],
    }),
    'access.client-closed': (p, f) => ({
      title: 'Clients closed connections before the response (499)',
      observed: `${f.n(n(p.count))} requests (${f.pct(n(p.share))}) were logged by nginx as 499: the client gave up before the response was sent.`,
      causes: [
        'Slow responses that clients or proxies abandon',
        'Monitoring or crawler timeouts',
        'Users navigating away',
      ],
      checks: [
        'Check response times of the affected paths',
        'See whether 499s coincide with 5xx bursts or slow periods',
      ],
    }),
    'access.rate-limited': (p, f) => ({
      title: 'Rate-limited requests (429)',
      observed: `${f.n(n(p.count))} requests received 429 Too Many Requests.`,
      causes: [
        'A rate limit doing its job against bots or scrapers',
        'A limit set too low for legitimate traffic (APIs, checkouts, crawlers)',
      ],
      checks: [
        'Check which clients received 429 and whether they are legitimate',
        'Review the configured limits for the affected paths',
      ],
    }),
    'access.not-found': (p, f) => ({
      title: 'Requests for missing pages (404)',
      observed: `${f.n(n(p.count))} requests received 404 Not Found. The most requested missing paths are listed below.`,
      causes: [
        'Broken internal or external links',
        'Removed or renamed pages without redirects',
        'Bots guessing URLs',
      ],
      checks: [
        'For paths requested mostly by browsers, look for the page that links to them',
        'Add redirects for moved content',
        'Ignore paths requested only by automated clients unless they matter to you',
      ],
    }),
    'access.slow-responses': (p, f) => ({
      title: 'Slow responses',
      observed: `Of ${f.n(n(p.count))} requests with a recorded duration, the median took ${f.ms(n(p.p50))}, the 95th percentile ${f.ms(n(p.p95))} and the 99th ${f.ms(n(p.p99))}.`,
      causes: [
        'Slow database queries or external API calls',
        'Insufficient backend workers, so requests wait in a queue',
        'Large responses or slow clients (the duration includes sending the response)',
      ],
      checks: [
        'Start with the slowest paths below',
        'Compare upstream time with total time if both are logged',
        'Check whether slowness is constant or tied to specific periods',
      ],
    }),
    'access.sensitive-file-exposed': (p, f) => ({
      title: 'Requests for sensitive files returned success',
      observed: `${f.count(n(p.paths), { one: 'path', other: 'paths' })} commonly used to leak secrets (such as /.env or /.git/config) answered with a 2xx status.`,
      causes: [
        'The file exists and is publicly readable',
        'The site returns 200 for every path (a catch-all page or single-page app), so nothing actually leaked',
      ],
      checks: [
        'Request each path yourself and look at the response',
        'If real content is served, block access, then rotate every credential the file contained',
        'Check the access log for other clients that downloaded the same path',
      ],
    }),
    'access.probing': (p, f) => ({
      title: 'Automated vulnerability probing',
      observed: `${f.n(n(p.count))} requests (${f.pct(n(p.share))}) targeted paths that scanners try on every site (/wp-login.php, /.env, /phpmyadmin and similar).`,
      causes: ['Routine internet-wide scanning; it rarely targets a site specifically'],
      checks: [
        'Make sure these paths return 404 or 403 unless the software is installed',
        'Keep installed software updated',
      ],
    }),
    'access.dominant-client': (p, f) => ({
      title: 'One client address dominates traffic',
      observed: `A single client address sent ${f.n(n(p.count))} requests (${f.pct(n(p.share))} of all requests).`,
      causes: [
        'A crawler, monitor or integration polling frequently',
        "A proxy, CDN or load balancer in front of the server (then the log shows its address instead of the visitors')",
        'Scraping or abuse',
      ],
      checks: [
        'Look at the User-Agent of that address',
        'If a proxy or CDN sits in front, log the real client address instead (for example nginx real_ip or Apache mod_remoteip)',
      ],
    }),
    'access.crawler-mismatch': (p, f) => ({
      title: 'Crawler names used from unexpected addresses',
      observed: `${f.n(n(p.count))} requests used the User-Agent of a crawler whose operator publishes its addresses, but came from outside those published ranges.`,
      causes: [
        'Scrapers or scanners pretending to be a search engine',
        'An outdated IP-range dataset (check its date in the report)',
      ],
      checks: [
        'Do not grant special treatment based on the User-Agent alone',
        'Refresh the IP-range datasets if they are old',
        'If this traffic is heavy, rate-limit it by address',
      ],
    }),
    'access.crawler-errors': (p, f) => ({
      title: 'Search crawlers receiving errors',
      observed: `${f.count(n(p.crawlers), { one: 'search crawler', other: 'search crawlers' })} received a high share of 4xx or 5xx responses.`,
      causes: [
        'Server errors during crawler visits',
        'Outdated URLs in sitemaps or internal links',
        'Firewall or rate-limit rules blocking crawlers',
      ],
      checks: [
        'Review the failed paths per crawler below',
        'Make sure security rules do not block verified crawlers',
        'This shows crawler access only; it says nothing about rankings or visibility',
      ],
    }),
    'access.robots-server-error': (p, f) => ({
      title: 'robots.txt returned server errors',
      observed: `${f.n(n(p.count))} of ${f.n(n(p.requests))} requests for /robots.txt received a 5xx or 429 status.`,
      causes: [
        'The application handles /robots.txt and failed',
        'Rate limiting or a firewall answering crawlers with 429/5xx',
      ],
      checks: [
        'Google documents that it stops crawling a site for the first 12 hours when robots.txt returns 5xx or 429, and may rely on a cached copy afterwards',
        'Serve robots.txt as a static file if possible',
        'Request /robots.txt yourself and confirm a 200 or 404 response',
      ],
    }),
    'access.sitemap-errors': (p, f) => ({
      title: 'Sitemap requests failed',
      observed: `${f.n(n(p.count))} of ${f.n(n(p.requests))} sitemap requests received a 4xx or 5xx status.`,
      causes: [
        'A sitemap URL listed in robots.txt or search-engine tools that no longer exists',
        'Sitemap generation failing',
      ],
      checks: [
        'Open the sitemap URLs yourself',
        'Compare them with the sitemap location announced in robots.txt',
      ],
    }),
    'access.malformed-requests': (p, f) => ({
      title: 'Requests that are not HTTP',
      observed: `${f.n(n(p.count))} logged requests (${f.pct(n(p.share))}) had a request line that is not an HTTP request.`,
      causes: ['TLS connections sent to a plain-HTTP port', 'Port scanners and malformed clients'],
      checks: ['Usually harmless; check the port configuration if real users are affected'],
    }),
    'access.redirect-heavy': (p, f) => ({
      title: 'Many redirects',
      observed: `${f.n(n(p.count))} responses (${f.pct(n(p.share))}) were redirects.`,
      causes: [
        'HTTP to HTTPS, www or trailing-slash rules hit by links that use the old form',
        'Redirect chains after migrations',
      ],
      checks: [
        'Update internal links to the final URLs',
        'Make sure each redirect goes to its destination in one hop',
      ],
    }),
    'access.window-new-error-paths': (p, f) => ({
      title: `Paths that started failing in "${p.labelB}"`,
      observed: `${f.count(n(p.paths), { one: 'path', other: 'paths' })} returned server errors in "${p.labelB}" (${f.count(n(p.count), { one: 'error', other: 'errors' })}) and none in "${p.labelA}".`,
      causes: [
        'A change made between the two windows (deploy, configuration, dependency upgrade) that affects these routes',
        'A dependency these routes use that became unavailable at that time',
      ],
      checks: [
        'List what changed between the windows and which of it these routes use',
        'Find the matching entries in the error log after the split time',
        'If the change can be reverted safely, check whether the errors stop',
      ],
    }),
    'access.window-error-increase': (p, f) => ({
      title: 'Server errors increased between the compared windows',
      observed: `The share of 5xx responses went from ${f.pct(n(p.a))} in "${p.labelA}" to ${f.pct(n(p.b))} in "${p.labelB}".`,
      causes: ['A change between the two windows (deploy, configuration, dependency)'],
      checks: [
        'Start with paths that failed only in the second window',
        'List what changed at the boundary between the windows',
      ],
    }),
    'errors.spike': (p, f) => ({
      title: 'Bursts of errors',
      observed: `Error entries rose sharply in ${f.count(n(p.incidents), { one: 'time window', other: 'time windows' })}, with up to ${f.n(n(p.peak))} errors in one burst.`,
      causes: [
        'A deployment or configuration change',
        'A dependency becoming unavailable',
        'A traffic peak',
      ],
      checks: [
        'Look at the groups listed for each window',
        'Correlate the windows with deploys, cron jobs and provider notices',
      ],
    }),
    'errors.frequent': (p, f) => ({
      title: 'Most frequent errors',
      observed: `The ${f.count(n(p.groups), { one: 'error group', other: 'error groups' })} below account for ${f.n(n(p.count))} entries. No documented pattern matched them, so no cause is suggested.`,
      checks: ['Read the example entries', 'Find the code at the file and line shown'],
    }),
    'errors.new-in-window': (p, f) => ({
      title: 'Errors that appeared only in the later window',
      observed: `${f.count(n(p.groups), { one: 'error group', other: 'error groups' })} occurred in "${p.labelB}" but not in "${p.labelA}".`,
      causes: ['A change introduced between the two windows'],
      checks: [
        'Compare these messages with what changed: code, configuration, PHP or package versions',
      ],
    }),
    'har.failed-requests': (p, f) => ({
      title: 'Failed requests',
      observed: `${f.n(n(p.count))} requests failed: ${f.n(n(p.serverErrors))} with 5xx, ${f.n(n(p.clientErrors))} with 4xx and ${f.n(n(p.noResponse))} without a response.`,
      causes: [
        'Server or application errors (5xx)',
        'Missing resources or denied access (4xx)',
        'Requests without a response were cancelled, blocked or failed at the network level; the HAR does not record why',
      ],
      checks: [
        'Open each failed URL in the list',
        'For requests without a response, look at the browser console for the reason',
      ],
    }),
    'har.blocked-by-client': (p, f) => ({
      title: 'Requests blocked by the browser or an extension',
      observed: `${f.n(n(p.count))} requests were blocked on the client (net::ERR_BLOCKED_BY_CLIENT).`,
      causes: ['An ad or tracking blocker in the browser that recorded the HAR'],
      checks: ['Repeat the recording without extensions if these requests matter'],
    }),
    'har.slow-server-response': (p, f) => ({
      title: 'Slow server response (time to first byte)',
      observed: `${f.count(n(p.count), { one: 'request', other: 'requests' })} waited at least 600 ms for the first byte; the longest wait was ${f.ms(n(p.maxWait))}.`,
      causes: [
        'Slow application code, database queries or external calls',
        'Server overload or cold caches',
      ],
      checks: [
        'Measure the same URL again to see whether it is consistent',
        'Check the server logs and application timing for these URLs',
      ],
    }),
    'har.slow-requests': (p, f) => ({
      title: 'Requests taking longer than one second',
      observed: `${f.count(n(p.count), { one: 'request', other: 'requests' })} took at least one second. The phase that took longest is shown for each.`,
      causes: [
        'Large downloads (receive)',
        'Connection setup (dns, connect, ssl)',
        'Queueing in the browser (blocked)',
      ],
      checks: ['Use the dominant phase to decide where to look: network, server or browser'],
    }),
    'har.redirect-chain': (p, f) => ({
      title: 'Redirect chain',
      observed: `A request went through ${f.count(n(p.hops), { one: 'redirect', other: 'redirects' })} before reaching its destination (${f.ms(n(p.totalMs))} in total).`,
      causes: ['HTTP to HTTPS, host or trailing-slash rules applied one after another'],
      checks: [
        'Link directly to the final URL',
        'Combine redirect rules so each URL redirects once',
      ],
    }),
    'har.duplicate-requests': (p, f) => ({
      title: 'Repeated downloads of the same URL',
      observed: `${f.count(n(p.urls), { one: 'URL was', other: 'URLs were' })} downloaded more than once (${f.n(n(p.requests))} requests in total) without being served from cache.`,
      causes: ['Polling', 'Missing cache headers', 'The same resource included twice by the page'],
      checks: [
        'Check whether the repetition is intended',
        'Add caching headers for static resources',
      ],
    }),
    'har.uncompressed-text': (p, f) => ({
      title: 'Text responses sent without compression',
      observed: `${f.count(n(p.count), { one: 'text response', other: 'text responses' })} (${f.bytes(n(p.bytes))} in total) had no Content-Encoding.`,
      causes: [
        'Compression disabled on the server or for these content types',
        'A proxy removing compression',
      ],
      checks: ['Enable gzip or Brotli for text, JSON, JavaScript, CSS and SVG'],
    }),
    'har.no-cache-validators': (p, f) => ({
      title: 'Static resources without caching headers',
      observed: `${f.count(n(p.count), { one: 'static resource has', other: 'static resources have' })} no Cache-Control, Expires, ETag or Last-Modified header.`,
      checks: [
        'Add Cache-Control (long lifetimes for versioned files) or validators so repeat visits can reuse them',
      ],
    }),
    'har.large-assets': (p, f) => ({
      title: 'Large resources',
      observed: `${f.count(n(p.count), { one: 'resource is', other: 'resources are' })} larger than 500 KB (${f.bytes(n(p.bytes))} in total).`,
      checks: [
        'Resize and recompress images; consider modern formats',
        'Split or trim large scripts',
      ],
    }),
    'har.mixed-content': (p, f) => ({
      title: 'Insecure requests from a secure page',
      observed: `${f.count(n(p.count), { one: 'resource was', other: 'resources were' })} requested over plain HTTP from an HTTPS page.`,
      causes: ['Hard-coded http:// URLs in content or templates'],
      checks: ['Change these URLs to https://; browsers block or upgrade such requests'],
    }),
    'har.cors-preflight-failed': (p, f) => ({
      title: 'CORS preflight failed',
      observed: `${f.count(n(p.count), { one: 'preflight (OPTIONS) request', other: 'preflight (OPTIONS) requests' })} did not receive a successful response.`,
      causes: [
        'The server does not handle OPTIONS for that route',
        'Authentication or a firewall rejecting OPTIONS requests',
      ],
      checks: [
        'Make the endpoint answer OPTIONS with 2xx and the Access-Control-Allow-* headers',
        'Check that authentication is not required for the preflight itself',
      ],
    }),
    'har.cors-origin-mismatch': (p, f) => ({
      title: 'CORS origin does not match',
      observed: `${f.count(n(p.count), { one: 'response allows', other: 'responses allow' })} a different origin than the one that made the request.`,
      causes: [
        'A hard-coded Access-Control-Allow-Origin value',
        'A cached response for another origin without Vary: Origin',
      ],
      checks: ['Return the requesting origin when it is allowed, and add Vary: Origin'],
    }),
    'har.cors-wildcard-credentials': (p, f) => ({
      title: 'CORS wildcard combined with credentials',
      observed: `${f.count(n(p.count), { one: 'response combines', other: 'responses combine' })} Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true. Browsers reject this for credentialed requests.`,
      checks: ['Return the specific origin instead of *'],
    }),
    'har.cors-header-missing': (p, f) => ({
      title: 'Cross-origin responses without CORS headers',
      observed: `${f.count(n(p.count), { one: 'cross-origin request', other: 'cross-origin requests' })} sent an Origin header and received no Access-Control-Allow-Origin. If page scripts read these responses, the browser blocks them.`,
      checks: [
        'Check the browser console for CORS messages before changing anything; these requests may not need CORS',
      ],
    }),
    'har.queueing': (p, f) => ({
      title: 'Requests waiting in the browser queue',
      observed: `${f.count(n(p.count), { one: 'request', other: 'requests' })} spent at least 300 ms blocked before being sent.`,
      causes: ['Connection limits per host over HTTP/1.1', 'Too many requests at once'],
      checks: [
        'Enable HTTP/2 or HTTP/3 on the server',
        'Reduce the number of requests during page load',
      ],
    }),
    'har.http1-many-requests': (p, f) => ({
      title: 'Many requests over HTTP/1.1',
      observed: `${f.count(n(p.hosts), { one: 'host served', other: 'hosts served' })} at least 20 requests over HTTP/1.x, where browsers open only a few connections per host.`,
      checks: ['Enable HTTP/2 on these hosts'],
    }),
    'correlation.errors-during-spike': (p, f) => ({
      title: 'Errors logged during the server-error burst',
      observed: `Between ${p.from} and ${p.to}, the access log shows ${f.n(n(p.requests))} server errors and the error log ${f.n(n(p.errors))} error entries.`,
      checks: [
        'Treat the overlap as a lead, not proof: confirm by matching request paths and times',
      ],
    }),
  },

  rules: {
    'php.memory-exhausted': (p, f) => ({
      title: `PHP memory limit reached${p.limitBytes ? ` (${f.bytes(n(p.limitBytes))})` : ''}`,
      causes: [
        'A request processes more data than expected (large exports, images, unbounded queries)',
        'A memory leak in a loop or plugin',
        'memory_limit set too low for the application',
      ],
      checks: [
        'Find the request that triggers it and the code at the reported file and line',
        'Only raise memory_limit after confirming the usage is legitimate',
      ],
    }),
    'php.max-execution-time': (p, f) => ({
      title: `PHP script exceeded its time limit${p.seconds ? ` (${f.n(n(p.seconds))} s)` : ''}`,
      causes: [
        'Slow external calls or database queries',
        'Long-running work done during a web request',
      ],
      checks: ['Profile the request', 'Move long work to a queue or background job'],
    }),
    'php.undefined-function': (p) => ({
      title: `Call to an undefined PHP function${p.name ? ` (${p.name})` : ''}`,
      causes: [
        'A PHP extension that is not installed or enabled',
        'Code written for an older PHP version (for example mysql_* functions removed in PHP 7)',
        'A missing include or a typo',
      ],
      checks: [
        'Compare the PHP version and enabled extensions with what the application requires',
        'Check whether the function exists in the current PHP version',
      ],
    }),
    'php.class-not-found': (p) => ({
      title: `Class not found${p.name ? ` (${p.name})` : ''}`,
      causes: [
        'Dependencies not installed or vendor/ incomplete after deploy',
        'Autoloader out of date',
        'Letter case in file names differing on a case-sensitive file system',
      ],
      checks: [
        'Run composer install and regenerate the autoloader',
        'Check that the deploy copied all files',
      ],
    }),
    'php.parse-error': () => ({
      title: 'PHP syntax (parse) error',
      causes: [
        'Code using syntax the installed PHP version does not support',
        'A partially uploaded or edited file',
      ],
      checks: [
        'Check the file and line reported',
        'Compare the required and installed PHP versions',
      ],
    }),
    'php.type-error': () => ({
      title: 'PHP type error',
      causes: [
        'Stricter type checks after a PHP upgrade (notably 8.x)',
        'Unexpected input, such as null where a value was assumed',
      ],
      checks: [
        'Look at the reported function and argument',
        'Check whether the error started after a PHP or dependency upgrade',
      ],
    }),
    'php.headers-sent': () => ({
      title: 'Headers already sent',
      causes: [
        'Output (whitespace, a byte-order mark, echo or a warning) before header() or setcookie()',
      ],
      checks: ['Look at the file and line the message names as the start of output'],
    }),
    'php.session': () => ({
      title: 'PHP session could not be started or saved',
      causes: ['The session directory is not writable or does not exist', 'The disk is full'],
      checks: ['Check session.save_path permissions and free disk space'],
    }),
    'php.open-permission': () => ({
      title: 'PHP could not open a file: permission denied',
      causes: [
        'File ownership or permissions changed, often after a deploy or restore',
        'The PHP process runs as a different user than expected',
      ],
      checks: ['Check ownership and permissions of the path named in the message'],
    }),
    'php.open-missing': () => ({
      title: 'PHP could not open a file: not found',
      causes: ['An include path or file missing after a deploy', 'A wrong relative path'],
      checks: ['Check that the file named in the message exists on the server'],
    }),
    'php.undefined-value': () => ({
      title: 'Undefined variable, array key or property',
      causes: ['Code assuming input that is not always present'],
      checks: ['Usually a warning, not a failure; fix it if it hides a logic error'],
    }),
    'php-fpm.max-children': (p, f) => ({
      title: `PHP-FPM pool reached its process limit${p.maxChildren ? ` (${f.n(n(p.maxChildren))})` : ''}`,
      causes: [
        'More concurrent requests than PHP-FPM workers',
        'Slow requests keeping workers busy',
      ],
      checks: [
        'Find what makes requests slow before raising pm.max_children',
        'Make sure the server has memory for more workers',
      ],
    }),
    'php-fpm.segfault': () => ({
      title: 'PHP-FPM worker crashed (segmentation fault)',
      causes: [
        'A faulty PHP extension (opcache, xdebug, image libraries)',
        'An incompatible extension after an upgrade',
      ],
      checks: [
        'Note which requests run when workers crash',
        'Disable recently added or updated extensions one at a time',
      ],
    }),
    'php-fpm.request-timeout': () => ({
      title: 'PHP-FPM terminated a request that ran too long',
      causes: ['request_terminate_timeout reached by a slow request'],
      checks: ['Find the slow script; the PHP-FPM slow log can show where it was stuck'],
    }),
    'php-fpm.slow': () => ({
      title: 'PHP-FPM slow request',
      causes: ['A request exceeded request_slowlog_timeout'],
      checks: ['Read the slow-log backtrace for the function that was running'],
    }),
    'db.access-denied': () => ({
      title: 'Database rejected the credentials',
      causes: [
        'Wrong user name, password or host in the application configuration',
        'Credentials changed or user privileges revoked',
      ],
      checks: ['Compare the configuration with the database user and its allowed hosts'],
    }),
    'db.too-many-connections': () => ({
      title: 'Database connection limit reached',
      causes: [
        'More application workers than allowed connections',
        'Connections not being closed or slow queries holding them',
      ],
      checks: [
        'Compare max_connections with the number of workers that connect',
        'Look for long-running queries',
      ],
    }),
    'db.connection-refused': () => ({
      title: 'Could not connect to the database',
      causes: [
        'The database server is stopped or restarting',
        'Wrong host, port or socket path',
        'A firewall blocking the connection',
      ],
      checks: [
        'Check whether the database is running',
        'Compare the configured host and port with the server',
      ],
    }),
    'db.gone-away': () => ({
      title: 'Database connection lost',
      causes: [
        'The database restarted or killed the connection',
        'Idle timeouts shorter than the application expects',
        'A query larger than max_allowed_packet',
      ],
      checks: [
        'Check the database log for restarts at the same time',
        'Compare wait_timeout with how long the application keeps connections',
      ],
    }),
    'db.deadlock': () => ({
      title: 'Database deadlock',
      causes: ['Transactions locking rows in different orders'],
      checks: [
        'Find the conflicting queries in the database deadlock report',
        'Retry the transaction in the application',
      ],
    }),
    'db.lock-timeout': () => ({
      title: 'Database lock wait timeout',
      causes: ['A long transaction holding locks'],
      checks: ['Look for long-running transactions at the same time'],
    }),
    'db.missing-table': () => ({
      title: 'Database table missing',
      causes: ['Migrations not run after a deploy', 'Wrong database selected'],
      checks: ['Compare the schema with what the code expects; run pending migrations'],
    }),
    'db.missing-column': () => ({
      title: 'Database column missing',
      causes: ['Code deployed before its migration'],
      checks: ['Run pending migrations; compare the schema with the code version'],
    }),
    'nginx.upstream-timeout': () => ({
      title: 'nginx timed out waiting for the backend',
      causes: [
        'The backend (PHP-FPM, application server) took longer than the proxy or FastCGI read timeout',
        'All backend workers busy',
      ],
      checks: [
        'Find what the slow requests have in common',
        'Check backend worker saturation at the same time',
      ],
    }),
    'nginx.upstream-unavailable': () => ({
      title: 'Backend socket refused new connections (queue full)',
      causes: ['The PHP-FPM listen queue is full because all workers are busy'],
      checks: ['Look for slow requests and PHP-FPM max_children warnings at the same time'],
    }),
    'nginx.upstream-socket-missing': () => ({
      title: 'Backend socket does not exist',
      causes: [
        'PHP-FPM or the application is not running',
        'The socket path in nginx differs from the backend configuration (for example after a PHP version change)',
      ],
      checks: ['Check that the backend service is running and compare the socket paths'],
    }),
    'nginx.upstream-refused': () => ({
      title: 'Backend refused the connection',
      causes: ['The backend is stopped or restarting', 'Wrong upstream address or port'],
      checks: ['Check the backend service status and the upstream address in nginx'],
    }),
    'nginx.upstream-closed': () => ({
      title: 'Backend closed the connection early',
      causes: [
        'The backend process crashed or was killed while handling the request',
        'Backend-side timeouts',
      ],
      checks: ['Check the backend logs for crashes or terminated requests at the same time'],
    }),
    'nginx.upstream-reset': () => ({
      title: 'Backend reset the connection',
      causes: ['The backend crashed or restarted mid-request'],
      checks: ['Check backend restarts and crashes at the same time'],
    }),
    'nginx.no-live-upstreams': () => ({
      title: 'No healthy backends available',
      causes: ['All servers in the upstream group were marked failed'],
      checks: ['Look at the errors just before this message to see why backends failed'],
    }),
    'nginx.body-too-large': (p, f) => ({
      title: `Upload larger than nginx allows${p.bytes ? ` (${f.bytes(n(p.bytes))})` : ''}`,
      causes: ['client_max_body_size is smaller than the uploads users send'],
      checks: [
        'Raise client_max_body_size where uploads are expected, together with PHP upload limits',
      ],
    }),
    'nginx.header-too-big': () => ({
      title: 'Backend response headers too large for nginx buffers',
      causes: ['Large cookies or many headers from the application'],
      checks: ['Increase fastcgi_buffer_size / proxy_buffer_size, or reduce cookie size'],
    }),
    'nginx.primary-script-unknown': () => ({
      title: 'PHP-FPM could not find the script',
      causes: [
        'SCRIPT_FILENAME or root points to the wrong directory',
        'PHP-FPM cannot read the document root',
      ],
      checks: [
        'Compare the root and SCRIPT_FILENAME in nginx with the file location and PHP-FPM permissions',
      ],
    }),
    'nginx.rate-limited': () => ({
      title: 'nginx rate limiting applied',
      causes: ['limit_req or limit_conn rules matched these clients'],
      checks: ['Check whether the limited clients are legitimate'],
    }),
    'nginx.worker-connections': () => ({
      title: 'nginx ran out of worker connections',
      causes: ['worker_connections too low for the traffic, or slow backends holding connections'],
      checks: ['Raise worker_connections (and the open-file limit) after checking backend latency'],
    }),
    'nginx.directory-forbidden': () => ({
      title: 'Directory listing forbidden',
      causes: ['A directory requested without an index file'],
      checks: ['Usually harmless; check the paths if real pages are affected'],
    }),
    'nginx.file-missing': () => ({
      title: 'Requested file not found',
      causes: ['Broken links, removed files or bots guessing paths'],
      checks: ['Look at the paths; ignore scanner noise'],
    }),
    'nginx.ssl-handshake': () => ({
      title: 'TLS handshake failures',
      causes: ['Old or broken clients and scanners'],
      checks: ['Usually noise; investigate only if real users report connection errors'],
    }),
    'apache.redirect-loop': () => ({
      title: 'Apache internal redirect loop',
      causes: ['Rewrite rules (often in .htaccess) that keep matching their own result'],
      checks: ['Review RewriteRule and RewriteCond conditions for the affected path'],
    }),
    'apache.max-request-workers': () => ({
      title: 'Apache reached MaxRequestWorkers',
      causes: ['More concurrent requests than Apache workers', 'Slow requests occupying workers'],
      checks: ['Find what makes requests slow before raising the limit'],
    }),
    'apache.denied': () => ({
      title: 'Access denied by Apache configuration',
      causes: ['Require/Deny rules or .htaccess restrictions matching these requests'],
      checks: ['Check the access rules for the denied paths'],
    }),
    'apache.script-headers': () => ({
      title: 'Script ended before sending headers',
      causes: [
        'The CGI/FastCGI process crashed or was killed',
        'Wrong permissions or interpreter on the script',
      ],
      checks: ['Look for errors from the script itself just before this message'],
    }),
    'apache.htaccess': () => ({
      title: 'Invalid .htaccess directive',
      causes: ['A directive from a module that is not enabled', 'A typo after editing .htaccess'],
      checks: ['Check the directive named in the message and whether its module is loaded'],
    }),
    'apache.modsecurity': () => ({
      title: 'ModSecurity blocked requests',
      causes: ['A web application firewall rule matched the request (sometimes a false positive)'],
      checks: ['Read the rule id in the full message before deciding whether to adjust it'],
    }),
    'apache.proxy-connect': () => ({
      title: 'Apache could not connect to the backend',
      causes: ['The backend service is stopped or overloaded'],
      checks: ['Check the backend service and its socket or port'],
    }),
    'apache.timeout': () => ({
      title: 'Apache timeout expired',
      causes: ['A slow backend or slow client'],
      checks: ['Check backend response times for the affected requests'],
    }),
    'apache.file-missing': () => ({
      title: 'File does not exist',
      causes: ['Broken links, removed files or bots guessing paths'],
      checks: ['Look at the paths; ignore scanner noise'],
    }),
    'laravel.storage-permission': () => ({
      title: 'Laravel cannot write to storage',
      causes: ['storage/ or bootstrap/cache not writable by the web-server user'],
      checks: ['Check ownership and permissions of storage/ and bootstrap/cache'],
    }),
    'laravel.app-key': () => ({
      title: 'Laravel application key missing',
      causes: ['APP_KEY not set in the environment'],
      checks: ['Check the .env file of the deployed release'],
    }),
    'app.csrf': () => ({
      title: 'CSRF token mismatch',
      causes: [
        'Expired sessions (long-open forms)',
        'Session cookies not sent (domain, SameSite or HTTPS settings)',
        'Caching of pages that contain tokens',
      ],
      checks: [
        'Check whether it affects all users or only old sessions',
        'Check session cookie settings and page caching',
      ],
    }),
    'wordpress.db': () => ({
      title: 'WordPress database error',
      causes: ['A plugin or theme query failing', 'Database server problems'],
      checks: ['Read the full query in the example to see which plugin issued it'],
    }),
    'mail.smtp': () => ({
      title: 'Sending e-mail failed',
      causes: [
        'Wrong SMTP credentials, host or port',
        'The mail server rejecting the connection or sender',
      ],
      checks: ["Check the SMTP settings and the mail provider's status"],
    }),
    'redis.connection': () => ({
      title: 'Redis connection problem',
      causes: ['Redis stopped, restarting or unreachable', 'Wrong password or host'],
      checks: ['Check that Redis is running and reachable from the application'],
    }),
    'system.disk-full': () => ({
      title: 'Disk full',
      causes: ['Logs, caches, backups or uploads filling the disk'],
      checks: ['Check free space and inode usage; find the largest directories'],
    }),
    'system.out-of-memory': () => ({
      title: 'Out of memory',
      causes: [
        'A process using more memory than available',
        "Too many workers for the server's memory",
      ],
      checks: ['Check memory usage and the kernel log for OOM kills at the same time'],
    }),
    'system.open-files': () => ({
      title: 'Too many open files',
      causes: [
        'The open-file limit (ulimit) too low for the number of connections',
        'A file-descriptor leak',
      ],
      checks: ['Compare the process limit with the number of open connections'],
    }),
    'net.dns': () => ({
      title: 'Host name could not be resolved',
      causes: ['DNS problems on the server', 'A wrong or expired host name in configuration'],
      checks: ['Resolve the host from the server itself'],
    }),
    'tls.certificate': () => ({
      title: 'TLS certificate problem on an outgoing connection',
      causes: ['An expired certificate on the remote side', 'An outdated CA bundle on the server'],
      checks: ["Check the remote certificate and the server's CA certificates"],
    }),
    'net.connection-refused': () => ({
      title: 'Connection refused',
      causes: ['The target service is not running or listens on another port'],
      checks: ['Identify the host and port from the message and check that service'],
    }),
    'net.timeout': () => ({
      title: 'Network timeout',
      causes: ['A slow or unreachable remote service', 'Firewall rules dropping traffic'],
      checks: ['Identify the remote endpoint and test it from the server'],
    }),
  },

  labels: {
    severity: { critical: 'Critical', warning: 'Warning', info: 'Info' },
    report: {
      title: 'SupportKit diagnostic report',
      generated: 'Generated',
      input: 'Input',
      format: 'Format',
      detected: 'detected automatically',
      chosen: 'chosen manually',
      timeRange: 'Time range',
      coverage: 'Coverage',
      metrics: 'Key numbers',
      findings: 'Findings',
      observed: 'Observed',
      causes: 'Possible causes (not verified)',
      checks: 'What to check',
      evidence: 'Evidence',
      limitations: 'Limitations',
      redaction: 'Redaction',
      notAnonymous:
        'This report was redacted automatically. It is not anonymous: review it before sharing.',
      noFindings: 'No rule produced a finding for this data.',
      records: 'Records analysed',
      lines: 'Lines read',
      invalid: 'Unparseable lines',
      skipped: 'Skipped lines',
      oversized: 'Lines over the length limit',
      timeZone: 'Time zone',
      requests: 'Requests',
      errors: 'Errors',
      crawlers: 'Crawlers',
      har: 'Network (HAR)',
      references: 'References',
      unverified: 'Unverified hypothesis',
      hypotheses: 'Hypotheses (not verified)',
      topPaths: 'Most requested paths',
      errorPaths: 'Paths with server errors',
      statusCodes: 'Status codes',
      groups: 'Error groups',
      count: 'Count',
      path: 'Path',
      share: 'Share',
      firstSeen: 'First seen',
      lastSeen: 'Last seen',
      crawler: 'Crawler',
      verified: 'Verified',
      mismatch: 'Outside published ranges',
      url: 'URL',
      status: 'Status',
      level: 'Level',
      message: 'Message',
      timing: 'Time',
      size: 'Size',
      type: 'Type',
      durations: 'Response times',
      example: 'Example',
      method: 'Method',
    },
    metrics: {
      requests: 'Requests',
      serverErrorShare: 'Server error share (5xx)',
      clientErrorShare: 'Client error share (4xx)',
      distinctClients: 'Distinct client addresses',
      bytes: 'Response body bytes',
      p50: 'Median response time',
      p95: '95th percentile response time',
      automatedShare: 'Automated clients share',
      crawlerRequests: 'Crawler requests',
      verifiedCrawlerRequests: 'Verified crawler requests',
      entries: 'Entries',
      errorEntries: 'Error and fatal entries',
      groups: 'Error groups',
      incidents: 'Error bursts',
      harRequests: 'Requests in HAR',
      harFailed: 'Failed requests',
      harTransfer: 'Transferred',
      harDuration: 'Duration of the recording',
    },
    detail: {
      requests: 'requests',
      share: 'share',
      automated: 'automated',
      other: 'other',
      p95: 'p95',
      mean: 'mean',
      max: 'max',
      verified: 'verified',
      s4xx: '4xx',
      s5xx: '5xx',
      before: 'before',
      count: 'count',
      baseline: 'usual level',
      waitMs: 'wait',
      totalMs: 'total',
      contentBytes: 'size',
      bytes: 'size',
      mime: 'type',
      type: 'type',
      error: 'error',
      origin: 'origin',
      allowOrigin: 'allowed origin',
    },
    redacted: {
      secret: 'secrets',
      ip: 'addresses',
      email: 'e-mail addresses',
      query: 'query values',
      'path-token': 'path tokens',
      'url-credentials': 'credentials in URLs',
      card: 'card numbers',
      'user-path': 'user names in paths',
      cookie: 'cookies',
      header: 'header values',
      body: 'bodies',
      fragment: 'URL fragments',
      user: 'user names',
    },
  },

  notes: {
    'time-floating': () =>
      'Timestamps in this log have no time zone. They are shown as recorded (server local time) and were not converted.',
    'time-assumed': (p) =>
      `Timestamps without a time zone were interpreted as ${p.zone}, as requested.`,
    'time-mixed': () =>
      'Some timestamps have a time zone and some do not; times from the two groups cannot be compared reliably.',
    'time-none': () => 'No timestamps were found, so time-based analysis was not possible.',
    'time-offsets': (p) => `Timestamps use the UTC offsets ${p.offsets}.`,
    'invalid-lines': (p, f) =>
      `${f.n(n(p.invalid))} of ${f.n(n(p.lines))} lines could not be parsed and were not analysed.`,
    'oversized-lines': (p, f) =>
      `${f.count(n(p.count), { one: 'line was', other: 'lines were' })} longer than the line-length limit and skipped.`,
    truncated: () =>
      'The compressed input ended early or was corrupt. Everything before that point was analysed.',
    'unmapped-tail': (p, f) =>
      `${f.count(n(p.count), { one: 'line', other: 'lines' })} had extra trailing fields (for example "${p.sample}") that the format does not describe. Describe them with a log pattern to use them.`,
    'duration-missing': () =>
      'The log does not record response times, so no latency analysis was possible.',
    'duration-ambiguous': (p) =>
      `The field "${p.key}" may be a duration, but its unit is not documented. Map it explicitly to use it.`,
    'approximate-tables': (p, f) =>
      `Some ranked tables reached their capacity; counts in them may be low by up to ${f.n(n(p.max))}, and entries left out occurred at most that many times.`,
    'groups-approximate': () =>
      'There were more distinct error groups than the tracking limit; rare groups may be missing.',
    'incidents-approximate': () =>
      'Some group counts inside error bursts are approximate because those groups were tracked at a coarser time resolution.',
    'visitors-not-people': () =>
      'Request counts and distinct client addresses are not visitors: one person can use several addresses, and many people can share one.',
    'bytes-include-headers': () =>
      'Byte counts in this log (sc-bytes) include the response headers as well as the body.',
    'bandwidth-method': () =>
      'Bandwidth is the sum of response body sizes as logged. It excludes headers (unless the format logs them), TLS overhead and anything served by a CDN.',
    'crawler-not-visibility': () =>
      'Crawler activity shows which automated clients requested pages. It does not measure search rankings, AI mentions, recommendations or citations.',
    'crawler-no-ranges': () =>
      'Crawler IP ranges were not loaded, so no crawler identity could be verified; all crawler names are as declared by the User-Agent.',
    'crawler-dataset-age': (p) =>
      `Crawler verification used official IP-range datasets fetched on ${p.date}. Operators change their ranges; refresh the datasets for current results.`,
    'crawler-private-ips': (p, f) =>
      `${f.count(n(p.count), { one: 'crawler request', other: 'crawler requests' })} came from private addresses (a proxy or load balancer in front of the server), so they could not be verified.`,
    'crawler-dns-unverified': () =>
      'Some crawlers can only be verified with DNS lookups, which SupportKit does not perform unless explicitly asked (CLI: supportkit verify-dns).',
    'har-timings-missing': (p, f) =>
      `${f.count(n(p.count), { one: 'entry has', other: 'entries have' })} no timing information.`,
    'har-timings-partial': (p, f) =>
      `${f.count(n(p.count), { one: 'entry has', other: 'entries have' })} only partial timing information.`,
    'har-sizes-missing': (p, f) =>
      `${f.count(n(p.count), { one: 'entry has', other: 'entries have' })} no size information.`,
    'har-types-inferred': (p, f) =>
      `The resource type of ${f.count(n(p.count), { one: 'entry', other: 'entries' })} was inferred from the MIME type because the browser did not record it.`,
    'har-entries-truncated': (p, f) =>
      `Only the first ${f.n(n(p.kept))} of ${f.n(n(p.total))} entries are listed individually; summaries include all of them.`,
    'redaction-warning': () =>
      'Redaction is automatic and cannot guarantee that every sensitive value was removed. Read the report before sharing it.',
    'redaction-pseudonymized': () =>
      'IP addresses were replaced with pseudonyms that stay consistent within this report. Pseudonymized data is not anonymous.',
    'redaction-truncated': () =>
      'IP addresses were shortened to their network (/24 for IPv4, /48 for IPv6).',
    'redaction-kept-ips': () =>
      'IP addresses were kept unchanged. This report contains personal data.',
    filtered: (p, f) =>
      `${f.count(n(p.count), { one: 'record was', other: 'records were' })} excluded by the active filters.`,
    'rule-observed': (p, f) =>
      `${f.count(n(p.count), { one: 'entry', other: 'entries' })} in ${f.count(n(p.groups), { one: 'group', other: 'groups' })} match this documented pattern.`,
    'correlation-skipped': () =>
      'The access log and the error log were not correlated because their time zones are not both known. Set the time zone of the log that has none to compare them.',
    'samples-excluded': () =>
      'Raw log lines are not included; error groups are shown as message templates with variable values removed.',
  },
};
