# Vetoly notices

Vetoly uses rules generated from public filter-list sources. The generated rules are transformed for Chrome Declarative Net Request and are not a verbatim redistribution of the original list syntax.

Sources used by the generator include the local `Lists/*.txt` inputs and:

- EasyList: https://easylist.to/easylist/easylist.txt
- EasyPrivacy: https://easylist.to/easylist/easyprivacy.txt
- Fanboy Annoyance: https://easylist.to/easylist/fanboy-annoyance.txt
- Fanboy Social: https://easylist.to/easylist/fanboy-social.txt
- EasyList Cookie List: https://secure.fanboy.co.nz/fanboy-cookiemonster.txt
- StevenBlack hosts: https://github.com/StevenBlack/hosts
- HaGeZi DNS Blocklists (pop-up and NSFW): https://github.com/hagezi/dns-blocklists
- Curated Vetoly priority hosts: `priority-hosts.txt`

Bundled image-classifier dependencies are TensorFlow.js 4.22.0 (Apache License 2.0) and NSFWJS 2.4.2 (MIT). Their license texts are included under `lib/` in the release package.

Generated rules are transformed for Chrome Declarative Net Request. The exact source URLs, hashes and generated counts are recorded in `rules-meta.json`. Please retain required upstream notices and review each source's current license and attribution requirements before publishing.

## Regional lists

Site-specific and domain-anchored rules are converted from these lists. Each keeps its authors' license:

- EasyList Germany, Liste FR, EasyList Italy, EasyList Spanish, EasyList Portuguese, EasyList Dutch, EasyList China, EasyList Hebrew, Liste AR (https://github.com/easylist): GPL-3.0 / CC BY-SA 3.0
- RU AdList (https://github.com/easylist/ruadlist): CC BY 3.0
- ABP Japanese filters (https://github.com/k2jp/abp-japanese-filters): GPL-3.0
- ABPindo (https://github.com/ABPindo/indonesianadblockrules): GPL-3.0 / CC BY-SA
- List-KR (https://github.com/List-KR/List-KR): GPL-3.0
- ABPVN (https://github.com/abpvn/abpvn): GPL-3.0
- Greek AdBlock Filter by kargig (https://github.com/kargig/greek-adblockplus-filter): CC BY-SA 4.0
