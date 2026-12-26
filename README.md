# Vetoly

Vetoly is a free Manifest V3 content blocker for Chrome. It blocks advertising, tracking and telemetry requests with Chrome Declarative Net Request and applies cosmetic filters in the page.

## Features

- Automatic daily network-rule updates from the public `adveto-rules` repository.
- Automatically refreshed adult-domain blocking, with packaged fallback rules.
- Global network rules with curated high-priority tracker coverage.
- Optional extended static ruleset when Chrome has available static rule quota.
- Cosmetic filtering for static and dynamically added page elements.
- Offline fallback to the last valid ruleset.
- Pause protection per website with one switch; the choice is remembered.
- Pop-up pages from known ad networks are blocked, and tabs a page opened on its own are closed when their destination is blocked.
- Regional filter lists (Germany, France, Italy, Spain, Portugal, Netherlands, Russia, Arabic, China, Israel, Japan, Indonesia, Korea, Vietnam, Greece) add site-specific rules without affecting other sites.
- Removes tracking parameters (`utm_*`, `fbclid`, `gclid` and similar) from page addresses; can be switched off in the popup.
- Element zapper: click any element to hide it permanently on that site; restore from the popup.
- YouTube: skips video ads, hides banner and promoted slots, and dismisses the "ad blockers are not allowed" dialog.
- Available in 23 languages, chosen automatically from the browser language.
- No account, subscription, telemetry or paid backend.

## Costs

Vetoly does not use paid APIs, cloud inference, a developer-operated server, or billing credentials. Runtime rules come from the public GitHub repository; the daily workflow runs in that public repository, where GitHub-hosted Actions for public repos do not incur runner charges under the current GitHub plan. The image classifier runs on-device. Users may use their normal internet or mobile-data allowance for rule downloads and, if they opt in, image requests to the images' existing hosts. No service bills the Vetoly developer for those requests.

## Development

Load the project as an unpacked extension from `chrome://extensions` with Developer mode enabled. The supported minimum Chrome version is 121.

Run the local checks:

```text
node --test tests/background.test.cjs
node --test tests/content.test.cjs
node --check background.js
node --check content.js
```

The rules generator is in `tools/build-rules.mjs`. It produces `rules.json`, `rules-extra.json`, `rules-nsfw.json`, `cosmetic-rules.json` and `rules-meta.json`. The GitHub Actions workflow rebuilds, validates and publishes all of these files daily.

The complete source flow is documented in `RULES-PIPELINE.md`. The project does not require the separate local `adveto-rules` clone in order to build or run.

## Privacy

Vetoly does not send browsing history, page contents, identifiers or analytics to its developer. Rule feeds are downloaded from GitHub, and cached rules and settings are stored locally. Chrome's native action badge shows the live per-tab count of network actions blocked or redirected by Vetoly. The popup may also show a detailed five-minute block-match count when Chrome exposes its matched-rule feedback API; otherwise it labels that detailed counter as unavailable. The explicit-image classifier is off until enabled in the popup; when enabled, selected third-party ad images are requested from their existing image hosts and classified on-device. Image data and classifications are not sent to Vetoly. See [PRIVACY.md](PRIVACY.md).

## Release

The `release` directory contains the clean extension package. The public privacy-policy URL is https://github.com/ChrisVSD/adveto-rules/blob/main/PRIVACY.md; enter it in the Chrome Web Store privacy-policy field. Review the third-party filter-list attribution requirements in `NOTICE.md`.

Create the package reproducibly with PowerShell:

```text
.\tools\package-release.ps1
```

The package script requires vendored image-classifier assets. Download the pinned dependencies first with `tools/fetch-ml-assets.ps1`.

## Explicit image filter

Vetoly can optionally hide explicit third-party ad images using an on-device machine-learning model. The filter is off by default and requires an explicit opt-in in the popup. It only examines large, click-through images from a different site than the page, when they are near the viewport. The image is requested from its host without cookies and analyzed locally; it is not uploaded to Vetoly.

Setup for developers: run `tools/fetch-ml-assets.ps1` once to vendor TensorFlow.js, NSFWJS and the model into `lib/` (NSFWJS is MIT licensed).

## NSFW content protection

Vetoly can additionally block known adult-content domains using HaGeZi's actively maintained NSFW list (MIT licensed, 110,000+ upstream domains). The package selects up to 29,900 rules for the static ruleset. If Chrome cannot enable that ruleset, up to 20,000 high-priority adult domains use dynamic capacity instead; when static NSFW protection is active, the dynamic budget remains available to ad rules. Adult blocks use higher priority than general filter exceptions. Domain blocking does not classify page content; the separate image classifier is opt-in (see "Explicit image filter" above).

## Architecture

```text
GitHub Actions (daily)                      Browser (Manifest V3)
  tools/build-rules.mjs      -> rules.json, cosmetic-rules.json (1.6.x)
  tools/build-rules-v2.mjs   -> rules-v2*.json, cosmetic-v2.json   -> background.js (service worker)
        |                                                              |- packaged static rulesets (declarativeNetRequest)
        +-- public lists: EasyList, EasyPrivacy, Fanboy,               |- remote rules as dynamic rules, last good copy kept offline
            regional lists, popup domains                              |- per-site pause: allowAllRequests + allow rules
                                                                       |- tracking-parameter ruleset (switchable)
                                                                       `- content.js / zapper.js / youtube-ads.js / image-filter.js
```

- **Network blocking** uses Chrome's Declarative Net Request. Domain lists are grouped into `requestDomains` rules so the whole set fits in the rule limits.
- **Safety of remote rules:** the service worker accepts only `block`, `allow` and `allowAllRequests` from the feed and caps their priority, so the feed can never redirect traffic.
- **Cosmetic filtering:** generic selectors are kept small; site-specific ones are indexed by domain, so each frame receives only the rules for its own host.
- **Large feeds** are stored in the Cache API (not `storage.local`) so that updates are not broadcast to every tab.
- **Privacy:** everything runs on the device. The only network requests are the daily rule downloads from GitHub and, if you opt in, image requests to the images' own hosts.

## License

The extension code is released under the GNU General Public License v3.0 (see `LICENSE`). The filter data keeps the licenses of the lists it is derived from; see `NOTICE.md`.
