# TikTok LIVE Studio likes integration research

## Confirmed from the supplied TT Game Studio Next archive

The file `_internal/studio-like-1402.json` contains a patch targeting an internal LIVE Studio module:

- It hooks the internal `ImService` `LikeMessage` event.
- It reads `payload.user.id`, `displayId`, `nickname`, avatar and `payload.count`.
- It accumulates raw event counts as activity hints per viewer.
- It queries `/webcast/room/interaction/user_summary` with `room_id_str` and `user_id_str`.
- It treats `data.like_count` (or top-level `like_count`) as the confirmed cumulative score and emits it as `exactLikes`.
- The polling scheduler prioritizes recently active viewers and periodically refreshes leaders. This is not equivalent to treating raw LikeMessage counts as exact totals.

The archive's visual files `likes-engine.js` and `likes-widget.js` are rendering code; they consume rows containing viewer identity and likes, and are not the TikTok data source.

## Version compatibility warning

The patch file is named `studio-like-1402.json`. The user's installed TikTok LIVE Studio is version `1.42.2`. The archive does not prove that the patch offsets/module hashes are compatible with 1.42.2.

Do not apply this patch to the user's installation. First identify the installed LIVE Studio executable/resources and compare the exact target module/build fingerprint. A version string alone is not sufficient to validate offsets.

## Collector integration contract

The Windows Collector should accept normalized records from a version-specific bridge:
```json
{
  "type": "viewer_like_exact",
  "roomId": "room-id",
  "viewer": {
    "id": "TikTok user ID",
    "username": "display id",
    "name": "nickname",
    "avatar": "https://..."
  },
  "likes": 123,
  "observedAt": "ISO-8601 timestamp"
}
```

Raw `LikeMessage.count` is activity evidence only. The Collector must not publish it as a confirmed cumulative viewer total. The independent room-wide total must come from a separately verified source and remain null if unavailable.

The bridge should send confirmed updates to the local Collector continuously. The Collector uploads a complete snapshot to the cloud API every 60 seconds; the overlay polls the snapshot endpoint every 60 seconds.

## Status

Research only. No LIVE Studio files have been patched, no Windows installer has been built, and the bridge has not yet been validated against LIVE Studio 1.42.2.
