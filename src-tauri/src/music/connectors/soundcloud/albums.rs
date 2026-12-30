use super::parse::{self, ApiPlaylist};
use super::{
    client, fetch, MusicAlbumRef, MusicArtistRef, MusicCatalogItem, MusicCatalogPage,
    MusicCatalogScope, MusicTrack,
};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Deserialize)]
struct Albums {
    collection: Vec<ApiPlaylist>,
    next_href: Option<String>,
}

fn partition(raw: &str, user: u64) -> Result<(&str, &str), String> {
    raw.strip_prefix(&format!("albums:{user}:"))
        .and_then(|value| value.split_once(':'))
        .filter(|(key, value)| {
            matches!(*key, "offset" | "cursor")
                && !value.trim().is_empty()
                && value.len() <= 2048
                && !value.chars().any(char::is_control)
        })
        .ok_or_else(|| "Invalid SoundCloud album cursor".into())
}

pub(super) async fn page(
    artist: &MusicArtistRef,
    cursor: Option<&str>,
) -> Result<MusicCatalogPage, String> {
    let user = parse::numeric_id(&artist.id).ok_or("Invalid SoundCloud artist id")?;
    let mut params = vec![
        ("limit", fetch::PAGE_LIMIT.to_string()),
        ("linked_partitioning", "1".into()),
    ];
    if let Some(cursor) = cursor {
        let (key, value) = partition(cursor, user)?;
        params.push((key, value.into()));
    }
    let body = client::get(&format!("/users/{user}/albums"), &params).await?;
    album_page(body, artist, user, cursor)
}

fn album_page(
    body: serde_json::Value,
    artist: &MusicArtistRef,
    user: u64,
    cursor: Option<&str>,
) -> Result<MusicCatalogPage, String> {
    let page: Albums =
        serde_json::from_value(body).map_err(|_| "Invalid SoundCloud album response")?;
    // Keep only the pagination parameter. Provider URLs can contain the client id.
    let next_cursor = page
        .next_href
        .filter(|href| !href.trim().is_empty())
        .map(|href| {
            let invalid = || "Invalid SoundCloud album pagination".to_string();
            let url = url::Url::parse(&href).map_err(|_| invalid())?;
            if url.scheme() != "https"
                || url.host_str() != Some("api-v2.soundcloud.com")
                || url.path() != format!("/users/{user}/albums")
                || page.collection.is_empty()
            {
                return Err(invalid());
            }
            let (key, value) = url
                .query_pairs()
                .find(|(key, _)| matches!(key.as_ref(), "offset" | "cursor"))
                .ok_or_else(invalid)?;
            let next = format!("albums:{user}:{key}:{value}");
            partition(&next, user)?;
            if cursor == Some(next.as_str()) {
                return Err(invalid());
            }
            if key == "offset" {
                let previous = cursor
                    .and_then(|raw| partition(raw, user).ok())
                    .and_then(|(_, old)| old.parse::<u64>().ok())
                    .unwrap_or(0);
                if value.parse::<u64>().is_ok_and(|at| at <= previous) {
                    return Err(invalid());
                }
            }
            Ok(next)
        })
        .transpose()?;
    let mut seen = HashSet::new();
    let items = page
        .collection
        .iter()
        .filter(|set| set.is_album.is_none() || parse::is_album(set))
        .filter_map(|set| parse::to_album_ref(set, Some(artist)))
        .filter(|album| seen.insert(album.id.clone()))
        .map(MusicCatalogItem::Album)
        .collect();
    Ok(MusicCatalogPage {
        items,
        next_cursor,
        total: None,
        scope: MusicCatalogScope::Catalog,
    })
}

pub(super) async fn tracks(album: &MusicAlbumRef) -> Result<Vec<MusicTrack>, String> {
    let id = album
        .id
        .parse::<u64>()
        .map_err(|_| "Invalid SoundCloud album id")?;
    let set = fetch::playlist_by_id(&album.id).await?;
    album_tracks(set, id, album).await
}

async fn album_tracks(
    set: ApiPlaylist,
    id: u64,
    album: &MusicAlbumRef,
) -> Result<Vec<MusicTrack>, String> {
    if set.id != Some(id) || (set.is_album.is_some() && !parse::is_album(&set)) {
        return Err("SoundCloud returned a different release".into());
    }
    let entries = set.tracks.ok_or("SoundCloud did not return album tracks")?;
    // track_count can include private tracks omitted from the public response.
    let count = entries.len();
    let mut tracks = fetch::hydrate(entries, count).await?;
    for track in &mut tracks {
        track.album = Some(album.title.clone());
        if track.artwork.is_empty() {
            track.artwork.clone_from(&album.artwork);
        }
    }
    Ok(tracks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn artist() -> MusicArtistRef {
        MusicArtistRef {
            id: "42".into(),
            name: "Example".into(),
            connector_id: "soundcloud".into(),
            artwork: None,
            subtitle: None,
        }
    }

    #[test]
    fn profile_keeps_single_track_albums_and_rejects_namesakes_and_playlists() {
        let response = json!({"collection": [
            {"id": 7, "title":"One", "is_album":true, "user_id":42, "track_count":1, "release_date":"2001-06-21T00:00:00Z", "tracks":[{"artwork_url":"cover-large.jpg"}]},
            {"id": 7, "title":"One"},
            {"id": 8, "title":"Other", "user":{"id": 43, "username":"Example"}},
            {"id": 9, "title":"List", "is_album":false},
            {"id": 10, "title":"Second"}
        ], "next_href":"https://api-v2.soundcloud.com/users/42/albums?offset=5&limit=5"});
        let page = album_page(response, &artist(), 42, None).unwrap();
        assert_eq!(page.items.len(), 2);
        let MusicCatalogItem::Album(album) = &page.items[0] else {
            panic!("album")
        };
        assert_eq!(album.id, "7");
        assert_eq!(album.artist, "Example");
        assert_eq!(album.year, Some(2001));
        assert_eq!(album.track_count, Some(1));
        assert_eq!(album.artwork, "cover-t500x500.jpg");
        assert_eq!(
            partition(page.next_cursor.as_deref().unwrap(), 42).unwrap(),
            ("offset", "5")
        );
        assert!(partition(page.next_cursor.as_deref().unwrap(), 43).is_err());
    }

    #[tokio::test]
    async fn album_keeps_public_tracks_in_order_even_when_private_entries_are_omitted() {
        let raw = json!({"id": 7, "title":"Release", "artwork_url":"cover.jpg", "is_album":false, "set_type":"ep", "track_count":4, "tracks":[
            {"id": 91, "title":"First", "media":{}},
            {"id": 44, "title":"Unavailable", "media":{}, "streamable":false},
            {"id": 32, "title":"Last", "media":{}}
        ]});
        let set = serde_json::from_value(raw).unwrap();
        let album = parse::to_album_ref(&set, Some(&artist())).unwrap();
        let tracks = album_tracks(set, 7, &album).await.unwrap();
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].id, "soundcloud:91");
        assert_eq!(tracks[1].id, "soundcloud:32");
        assert!(
            tracks
                .iter()
                .all(|track| track.album.as_deref() == Some("Release")
                    && track.artwork == "cover.jpg")
        );
        let raw = json!({"id": 7, "title":"Release", "is_album":true});
        assert!(
            album_tracks(serde_json::from_value(raw).unwrap(), 7, &album)
                .await
                .is_err()
        );
    }

    #[test]
    fn malformed_and_stale_pages_are_not_empty_discographies() {
        let opaque = album_page(json!({"collection":[{"id":1,"title":"Release"}], "next_href":"https://api-v2.soundcloud.com/users/42/albums?cursor=abc%3A123&client_id=omitted"}), &artist(),42,None).unwrap();
        assert_eq!(
            opaque.next_cursor.as_deref(),
            Some("albums:42:cursor:abc:123")
        );
        assert!(album_page(json!({}), &artist(), 42, None).is_err());
        assert!(album_page(json!({"collection":[]}), &artist(), 42, None)
            .unwrap()
            .items
            .is_empty());
        for url in [
            "https://api-v2.soundcloud.com/users/43/albums?offset=20",
            "https://api-v2.soundcloud.com/users/42/albums?offset=10",
        ] {
            assert!(album_page(
                json!({"collection":[{}], "next_href":url}),
                &artist(),
                42,
                Some("albums:42:offset:10")
            )
            .is_err());
        }
    }

    #[test]
    fn search_and_home_split_mixed_sets_by_metadata() {
        for (metadata, album) in [
            (json!({"is_album":true}), true),
            (json!({"set_type":"album"}), true),
            (json!({"is_album":false,"set_type":"ep"}), true),
            (json!({"playlist_type":"EP"}), true),
            (json!({"is_album":false}), false),
            (json!({}), false),
        ] {
            let mut raw = metadata;
            raw["user"] = json!({"username":"Example"});
            raw["title"] = json!("Album");
            raw["id"] = json!(3);
            let item = parse::set_item(&serde_json::from_value(raw).unwrap()).unwrap();
            assert_eq!(matches!(item, MusicCatalogItem::Album(_)), album);
        }
    }
}
