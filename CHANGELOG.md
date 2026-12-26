# Changelog

## 1.9.0
- Popup fully translated into 23 languages, including status and error messages; numbers follow the browser locale.
- Added Portuguese (Portugal), Traditional Chinese, Indonesian, Vietnamese, Ukrainian, Hindi, Swedish and Czech.

## 1.8.x
- Pause protection per website (replaces the global switch).
- Tracking-parameter cleaner, element zapper, regional filter lists (15 lists) and site-specific hiding rules.
- YouTube: ad data is removed before the player sees it, paused ads no longer stall the video, banner clutter is hidden.
- Rule feeds are stored in the Cache API; rules are accepted only as block/allow/allowAllRequests with capped priority.
- Regional lists can no longer block the traffic of large platforms (fixes YouTube breaking in 1.8.0/1.8.1).
- The packaged cosmetic rules file is no longer web-accessible.

## 1.7.0
- Compact rule format (`requestDomains`) that fits EasyList, EasyPrivacy and the pop-up list in the rule limits.
- Substitute scripts for Google Analytics and Hotjar.
