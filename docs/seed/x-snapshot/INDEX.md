# X creator posts export

[Download the CSV](./items.csv)

The export contains **2031 unique public posts across all 19 supplied profiles**. It includes 830 authored replies. Reposts were excluded. Each profile was capped at 1,000 of its newest posts. The coverage table below compares exported rows with each account's reported post total.

## Sources and cost

Rows came from: altimis/scweet (985 rows), xquik/x-tweet-scraper (910 rows), danek/twitter-scraper (78 rows), kaitoeasyapi/twitter-x-data-tweet-scraper-pay-per-result-cheapest (49 rows), apidojo/tweet-scraper (8 rows), codeperfection/x-twitter-scraper (1 rows). Earlier runs cost about $0.56. The latest Scweet run billed 500 result rows at a listed $0.0003 each plus the $0.006 start, about $0.16; later total charges remain unverified. No new subscription was purchased.

## Links and media

- Verified 922 unique image URLs, 116 unique MP4 URLs, and 181 unique video thumbnail URLs. Verification checked an HTTP response and the first bytes of the expected file type on December 18, 2026.
- 175 posts had at least one image or video asset without a verified direct URL. This includes 0 image and 64 video asset occurrences, counting repeats. The CSV leaves those URLs blank and records their status in the media columns. 1 thumbnail asset occurrences lacked a verified thumbnail URL.
- The `first_image_url` and `first_video_mp4_url` columns hold direct links. The corresponding JSON columns contain all verified direct links for a post. `quoted_media_json` holds any embedded quoted-post media the scraper supplied.
- The Scweet rows in the latest run carried no media data from the source, so their media columns are empty rather than verified.

## Metrics

Counts reflect the scrape window. Blank values mean the source did not provide that metric. Import ID columns as text to preserve every digit in a spreadsheet. A protective leading apostrophe marks text that a spreadsheet could otherwise interpret as a formula.

| Metric | Posts with a value |
| --- | ---: |
| Views | 1897 |
| Impressions | 0 |
| Likes | 2031 |
| Reposts | 2031 |
| Replies | 2031 |
| Quotes | 2031 |
| Bookmarks | 2031 |

## Profile coverage

"Account posts" is the account's reported total post count at scrape time, which includes replies and reposts, so it is an upper bound on what could be exported. Three accounts (@georgewritess, @Kenny_GTM and @itsjacobbreton) have fewer than 1,000 posts in total. For the other profiles, the shared X scraping queue on Apify's free plan was at capacity, which stopped the remaining collection.

| Profile | Exported posts | Account posts |
| --- | ---: | ---: |
| [@AaronxShepherd](https://x.com/AaronxShepherd) | 71 | 9410 |
| [@Aidanb2b](https://x.com/Aidanb2b) | 89 | 14627 |
| [@codyschneider](https://x.com/codyschneider) | 164 | 20926 |
| [@coldemailchris](https://x.com/coldemailchris) | 74 | 9241 |
| [@DanniChenGTM](https://x.com/DanniChenGTM) | 113 | 0 |
| [@DinScales26](https://x.com/DinScales26) | 74 | 2023 |
| [@EXM7777](https://x.com/EXM7777) | 180 | 7165 |
| [@freddiexpott](https://x.com/freddiexpott) | 130 | 1712 |
| [@georgewritess](https://x.com/georgewritess) | 109 | 0 |
| [@gtm_engineer](https://x.com/gtm_engineer) | 78 | 1205 |
| [@itsalexvacca](https://x.com/itsalexvacca) | 91 | 5058 |
| [@itsjacobbreton](https://x.com/itsjacobbreton) | 95 | 243 |
| [@kalashnikovapv](https://x.com/kalashnikovapv) | 76 | 18771 |
| [@Kenny_GTM](https://x.com/Kenny_GTM) | 82 | 289 |
| [@LoganTGott](https://x.com/LoganTGott) | 228 | 78011 |
| [@NickAbraham12](https://x.com/NickAbraham12) | 84 | 23320 |
| [@paolo_scales](https://x.com/paolo_scales) | 99 | 5912 |
| [@ValKatayev](https://x.com/ValKatayev) | 55 | 8447 |
| [@VibeMarketer_](https://x.com/VibeMarketer_) | 139 | 5958 |
