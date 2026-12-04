# Third-party notices

SupportKit's own code is licensed under the Apache License 2.0 (see `LICENSE`). The following third-party material is included in what SupportKit distributes.

## Crawler IP-range snapshot

`packages/core/src/crawlers/data/datasets.ts` contains IP address ranges that crawler operators publish so that site owners can verify their crawlers. The snapshot records, for each file, the URL it was downloaded from, the download time, the operator's own timestamp where there is one, and a SHA-256 of the downloaded file. The data is used only for that purpose and is refreshed with `scripts/update-crawler-datasets.mjs`. Operators' names are used to identify their crawlers; SupportKit is not affiliated with or endorsed by any of them.

| Dataset                                 | Operator     | Source                                                                                       |
| --------------------------------------- | ------------ | -------------------------------------------------------------------------------------------- |
| `google-common-crawlers`                | Google       | <https://developers.google.com/static/crawling/ipranges/common-crawlers.json>                |
| `google-special-crawlers`               | Google       | <https://developers.google.com/static/crawling/ipranges/special-crawlers.json>               |
| `google-user-triggered-fetchers`        | Google       | <https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers.json>        |
| `google-user-triggered-fetchers-google` | Google       | <https://developers.google.com/static/crawling/ipranges/user-triggered-fetchers-google.json> |
| `google-user-triggered-agents`          | Google       | <https://developers.google.com/static/crawling/ipranges/user-triggered-agents.json>          |
| `bing-bingbot`                          | Microsoft    | <https://www.bing.com/toolbox/bingbot.json>                                                  |
| `openai-gptbot`                         | OpenAI       | <https://openai.com/gptbot.json>                                                             |
| `openai-searchbot`                      | OpenAI       | <https://openai.com/searchbot.json>                                                          |
| `openai-chatgpt-user`                   | OpenAI       | <https://openai.com/chatgpt-user.json>                                                       |
| `openai-adsbot`                         | OpenAI       | <https://openai.com/adsbot.json>                                                             |
| `anthropic-bots`                        | Anthropic    | <https://claude.com/crawling/bots.json>                                                      |
| `anthropic-sail`                        | Anthropic    | <https://claude.com/.well-known/sail>                                                        |
| `apple-applebot`                        | Apple        | <https://search.developer.apple.com/applebot.json>                                           |
| `perplexity-perplexitybot`              | Perplexity   | <https://www.perplexity.ai/perplexitybot.json>                                               |
| `perplexity-user`                       | Perplexity   | <https://www.perplexity.ai/perplexity-user.json>                                             |
| `duckduckgo-duckduckbot`                | DuckDuckGo   | <https://duckduckgo.com/duckduckbot.json>                                                    |
| `duckduckgo-duckassistbot`              | DuckDuckGo   | <https://duckduckgo.com/duckassistbot.json>                                                  |
| `amazon-amazonbot`                      | Amazon       | <https://developer.amazon.com/amazonbot/ip-addresses/>                                       |
| `amazon-searchbot`                      | Amazon       | <https://developer.amazon.com/amazonbot/searchbot-ip-addresses/>                             |
| `amazon-user`                           | Amazon       | <https://developer.amazon.com/amazonbot/live-ip-addresses/>                                  |
| `commoncrawl-ccbot`                     | Common Crawl | <https://index.commoncrawl.org/ccbot.json>                                                   |
| `mistral-user`                          | Mistral AI   | <https://mistral.ai/mistralai-user-ips.json>                                                 |
| `mistral-index`                         | Mistral AI   | <https://mistral.ai/mistralai-index-ips.json>                                                |
| `ahrefs-crawler`                        | Ahrefs       | <https://api.ahrefs.com/v3/public/crawler-ip-ranges>                                         |
| `uptimerobot`                           | UptimeRobot  | <https://api.uptimerobot.com/meta/ips>                                                       |

The crawler registry (`packages/core/src/crawlers/registry.ts`) is written for SupportKit from each operator's public documentation, which it links to.

## fflate

The core library depends on fflate 0.8.3 for gzip decompression, and the browser app and the single-file CLI bundle it.

```
MIT License

Copyright (c) 2026 Arjun Barrett

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Preact

The browser app (`apps/web`, `supportkit.html`) bundles Preact.

```
The MIT License (MIT)

Copyright (c) 2015-present Jason Miller

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono

The browser app bundles the Latin and Latin Extended subsets of these fonts, as packaged by Fontsource (`@fontsource-variable/atkinson-hyperlegible-next`, `@fontsource-variable/atkinson-hyperlegible-mono`).

Copyright 2020-2024 The Atkinson Hyperlegible Next Project Authors (https://github.com/googlefonts/atkinson-hyperlegible-next)
Copyright 2020-2024 The Atkinson Hyperlegible Mono Project Authors (https://github.com/googlefonts/atkinson-hyperlegible-next-mono)

```
This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
