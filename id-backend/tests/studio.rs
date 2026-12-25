use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use serde_json::{Value, json};
use spyder_id_runtime::{
    http::{StateData, router},
    ops,
    store::Store,
};
use tempfile::TempDir;
use tower::ServiceExt;

const HOST: &str = "127.0.0.1:4197";
const ORIGIN: &str = "http://127.0.0.1:4197";
struct User {
    cookie: String,
    csrf: String,
}
struct Pilot {
    _temp: TempDir,
    store: Store,
    app: Router,
    a: User,
    b: User,
}
async fn setup() -> Pilot {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("db.sqlite")).unwrap();
    async fn add(store: &Store, who: &str) -> User {
        store
            .provision(
                who.into(),
                who.into(),
                who.into(),
                "personal".into(),
                who.into(),
            )
            .await
            .unwrap();
        let token = store.issue(who.into(), 3600).await.unwrap();
        let principal = store.principal(token.clone()).await.unwrap();
        User {
            cookie: format!("__Host-spyder_session={token}"),
            csrf: Store::csrf(&principal, &token),
        }
    }
    let a = add(&store, "aziz").await;
    let b = add(&store, "umar").await;
    let app = router(StateData::new(store.clone(), HOST.into(), ORIGIN.into()));
    Pilot {
        _temp: dir,
        store,
        app,
        a,
        b,
    }
}
impl Pilot {
    async fn request(
        &self,
        user: Option<&User>,
        method: &str,
        path: &str,
        data: Body,
        typ: &str,
        version: Option<i64>,
    ) -> (u16, Vec<u8>) {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", HOST)
            .header("content-type", typ);
        if let Some(u) = user {
            req = req
                .header("cookie", &u.cookie)
                .header("origin", ORIGIN)
                .header("x-csrf-token", &u.csrf);
        }
        if let Some(v) = version {
            req = req.header("if-match", format!("\"v{v}\""));
        }
        let res = self
            .app
            .clone()
            .oneshot(req.body(data).unwrap())
            .await
            .unwrap();
        assert_eq!(res.headers()["cache-control"], "no-store");
        let status = res.status().as_u16();
        if status == 200 && path.contains("/assets/") {
            assert_eq!(res.headers()["content-type"], "image/jpeg");
        }
        (
            status,
            to_bytes(res.into_body(), 2_097_152).await.unwrap().to_vec(),
        )
    }
    async fn write(
        &self,
        user: &User,
        method: &str,
        path: &str,
        body: Value,
        version: Option<i64>,
        expected: u16,
    ) -> Value {
        let (status, bytes) = self
            .request(
                Some(user),
                method,
                path,
                Body::from(body.to_string()),
                "application/json",
                version,
            )
            .await;
        assert_eq!(
            status,
            expected,
            "{method} {path}: {}",
            String::from_utf8_lossy(&bytes)
        );
        if status == 204 {
            return Value::Null;
        }
        serde_json::from_slice(&bytes).unwrap()
    }
    async fn get(&self, user: Option<&User>, path: &str, expected: u16) -> Vec<u8> {
        let (status, bytes) = self
            .request(user, "GET", path, Body::empty(), "application/json", None)
            .await;
        assert_eq!(status, expected, "{path}");
        bytes
    }
    async fn upload(&self, user: &User, space: &str, data: Vec<u8>, expected: u16) -> Value {
        let path = format!("/v1/spaces/{space}/assets");
        let (status, bytes) = self
            .request(
                Some(user),
                "POST",
                &path,
                Body::from(data),
                "application/octet-stream",
                None,
            )
            .await;
        assert_eq!(status, expected, "{path}");
        serde_json::from_slice(&bytes).unwrap()
    }
}
fn png() -> Vec<u8> {
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(32, 24)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    bytes.into_inner()
}
fn draft(studio: Value) -> Value {
    json!({"content":{"title":"Umar Auto","template":"Corporate","kind":"business","bio":"hidden bio","phone":"+998901234567","email":"private@example.org","studio":studio},"visibility":"public"})
}
#[tokio::test]
async fn studio_photos_follow_draft_publication_and_permissions() {
    let f = setup().await;
    let id = f.upload(&f.a, "aziz", png(), 201).await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let private = format!("/v1/spaces/aziz/assets/{id}");
    let public = format!("/v1/public/aziz/personal/assets/{id}");
    let bytes = f.get(Some(&f.a), &private, 200).await;
    assert_eq!(&bytes[..2], &[255, 216]);
    assert!(image::load_from_memory(&bytes).is_ok());
    f.get(Some(&f.b), &private, 404).await;
    f.get(None, &public, 404).await;
    f.upload(&f.b, "aziz", png(), 404).await;
    f.write(
        &f.a,
        "PUT",
        "/v1/spaces/aziz/members/umar",
        json!({"edit":false,"publish":false}),
        None,
        200,
    )
    .await;
    f.get(Some(&f.b), &private, 200).await;
    f.upload(&f.b, "aziz", png(), 403).await;
    f.write(
        &f.a,
        "PUT",
        "/v1/spaces/aziz/members/umar",
        json!({"edit":true,"publish":false}),
        None,
        200,
    )
    .await;
    let second = f.upload(&f.b, "aziz", png(), 201).await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let foreign = f.upload(&f.b, "umar", png(), 201).await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    f.write(
        &f.a,
        "PUT",
        "/v1/spaces/aziz/draft",
        draft(json!({"avatar":foreign})),
        Some(1),
        422,
    )
    .await;
    f.write(&f.a,"PUT","/v1/spaces/aziz/draft",draft(json!({"avatar":id,"showContacts":false,"showBio":false,"sections":[{"kind":"person","title":"Manager","role":"Sales","phone":"+998901234568","image":id}]})),Some(1),200).await;
    f.get(None, &public, 404).await;
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/publish",
        json!({"expectedVersion":2}),
        None,
        200,
    )
    .await;
    assert_eq!(bytes, f.get(None, &public, 200).await);
    let visible: Value =
        serde_json::from_slice(&f.get(None, "/v1/public/aziz", 200).await).unwrap();
    for k in ["phone", "email", "bio"] {
        assert!(visible["content"].get(k).is_none());
    }
    assert_eq!(
        visible["content"]["studio"]["sections"][0]["phone"],
        "+998901234568"
    );
    f.write(
        &f.a,
        "PUT",
        "/v1/spaces/aziz/draft",
        draft(json!({"avatar":second})),
        Some(2),
        200,
    )
    .await;
    f.get(
        None,
        &format!("/v1/public/aziz/personal/assets/{second}"),
        404,
    )
    .await;
    // Simulate expiry of every staged image. Published and saved draft references remain.
    f.store
        .run(|db| {
            db.execute("UPDATE studio_assets SET staged_until=0", [])?;
            Ok(())
        })
        .await
        .unwrap();
    f.store.maintenance().await.unwrap();
    f.get(None, &public, 200).await;
    f.get(Some(&f.a), &format!("/v1/spaces/aziz/assets/{second}"), 200)
        .await;
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/publish",
        json!({"expectedVersion":3}),
        None,
        200,
    )
    .await;
    f.get(None, &public, 404).await;
    f.get(
        None,
        &format!("/v1/public/aziz/personal/assets/{second}"),
        200,
    )
    .await;
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/unpublish",
        json!({"expectedVersion":3}),
        None,
        204,
    )
    .await;
    f.get(
        None,
        &format!("/v1/public/aziz/personal/assets/{second}"),
        404,
    )
    .await;
    f.write(
        &f.a,
        "DELETE",
        "/v1/spaces/aziz/members/umar",
        Value::Null,
        None,
        204,
    )
    .await;
    f.get(Some(&f.b), &private, 404).await;
}
#[tokio::test]
async fn typed_sections_reject_invalid_and_foreign_payloads() {
    let f = setup().await;
    for studio in [
        json!({"blur":25}),
        json!({"primaryColor":"red;display:none"}),
        json!({"avatar":"https://example.org"}),
        json!({"sections":[{"kind":"link","title":"Visit","url":"javascript:alert(1)"}]}),
        json!({"sections":[{"kind":"link","title":"Visit","url":"https://host.example@evil.example/"}]}),
        json!({"sections":[{"kind":"photo","title":"Missing"}]}),
        json!({"sections":[{"kind":"contact","title":"Missing"}]}),
        json!({"sections":[{"kind":"text","title":"No unexpected keys","url":"https://example.org"}]}),
        json!({"sections":vec![json!({"kind":"text","title":"A"});17]}),
    ] {
        f.write(
            &f.a,
            "PUT",
            "/v1/spaces/aziz/draft",
            draft(studio),
            Some(1),
            422,
        )
        .await;
    }
    f.upload(&f.a, "aziz", b"<svg onload='alert(1)'/>".to_vec(), 422)
        .await;
    let ok = draft(
        json!({"primaryColor":"#252525","blur":12,"sections":[{"kind":"link","title":"Visit","url":"https://example.org/catalog?q=car"},{"kind":"text","title":"About","description":"Body"}]}),
    );
    f.write(&f.a, "PUT", "/v1/spaces/aziz/draft", ok, Some(1), 200)
        .await;
}
#[tokio::test]
async fn version_two_migration_and_studio_backup() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v2.sqlite");
    let c = rusqlite::Connection::open(&path).unwrap();
    c.execute_batch(include_str!("../migrations/001.sql"))
        .unwrap();
    c.execute_batch(include_str!("../migrations/002.sql"))
        .unwrap();
    c.pragma_update(None, "user_version", 2).unwrap();
    c.execute("INSERT INTO accounts VALUES('old','old',1)", [])
        .unwrap();
    drop(c);
    let store = Store::open(&path).unwrap();
    assert!(store.issue("old".into(), 3600).await.is_ok());
    assert_eq!(
        store
            .run(|db| Ok(db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?))
            .await
            .unwrap(),
        6
    );
    drop(store);
    let backup = dir.path().join("backup.sqlite");
    ops::backup(&path, &backup).unwrap();
    let restored = dir.path().join("restored.sqlite");
    ops::restore(&backup, &restored).unwrap();
    assert!(Store::open(&restored).is_ok());
}

#[tokio::test]
async fn physical_card_links_are_owned_revocable_and_resolve_current_published_snapshot() {
    let f = setup().await;
    let path = "/v1/spaces/aziz/cards";
    let label = json!({"label":"Card 1"});
    f.get(None, path, 401).await;
    f.get(Some(&f.b), path, 404).await;
    f.write(&f.a, "POST", path, label.clone(), None, 409).await;
    f.write(
        &f.a,
        "PUT",
        "/v1/spaces/aziz/members/umar",
        json!({"edit":true,"publish":true}),
        None,
        200,
    )
    .await;
    f.get(Some(&f.b), path, 404).await;
    f.write(&f.b, "POST", path, label.clone(), None, 404).await;
    f.write(
        &f.a,
        "PUT",
        "/v1/spaces/aziz/draft",
        draft(json!({"showContacts":false})),
        Some(1),
        200,
    )
    .await;
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/publish",
        json!({"expectedVersion":2}),
        None,
        200,
    )
    .await;
    for body in [
        json!({"label":""}),
        json!({"label":"A\nB"}),
        json!({"label":"X","url":"https://evil.invalid"}),
    ] {
        f.write(&f.a, "POST", path, body, None, 422).await;
    }
    let first = f.write(&f.a, "POST", path, label, None, 201).await;
    let id = first["id"].as_str().unwrap();
    assert_eq!(id.len(), 32);
    assert_eq!(first["revoked"], false);
    let scan = format!("/v1/public/cards/{id}");
    let value: Value = serde_json::from_slice(&f.get(None, &scan, 200).await).unwrap();
    assert_eq!(value["content"]["title"], "Umar Auto");
    assert!(value["content"].get("phone").is_none());
    assert!(value.get("label").is_none() && value.get("id").is_none());
    let mut next = draft(json!({}));
    next["content"]["title"] = json!("New website");
    next["visibility"] = json!("unlisted");
    f.write(&f.a, "PUT", "/v1/spaces/aziz/draft", next, Some(2), 200)
        .await;
    assert_eq!(
        serde_json::from_slice::<Value>(&f.get(None, &scan, 200).await).unwrap(),
        value
    );
    // The link follows the next publication, even if unlisted.
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/publish",
        json!({"expectedVersion":3}),
        None,
        200,
    )
    .await;
    let changed: Value = serde_json::from_slice(&f.get(None, &scan, 200).await).unwrap();
    assert_eq!(changed["content"]["title"], "New website");
    f.get(None, "/v1/public/aziz", 404).await;
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/unpublish",
        json!({"expectedVersion":3}),
        None,
        204,
    )
    .await;
    f.get(None, &scan, 404).await;
    f.write(
        &f.a,
        "POST",
        "/v1/spaces/aziz/publish",
        json!({"expectedVersion":4}),
        None,
        200,
    )
    .await;
    f.get(None, &scan, 200).await;
    let revoke = format!("{path}/{id}");
    f.write(&f.b, "DELETE", &revoke, Value::Null, None, 404)
        .await;
    f.write(&f.a, "DELETE", &revoke, Value::Null, None, 204)
        .await;
    f.write(&f.a, "DELETE", &revoke, Value::Null, None, 204)
        .await;
    f.get(None, &scan, 404).await;
    f.get(None, "/v1/public/aziz?space=personal", 200).await;
    let links: Value = serde_json::from_slice(&f.get(Some(&f.a), path, 200).await).unwrap();
    assert_eq!(links[0]["revoked"], true);
    f.get(None, "/v1/public/cards/xyz", 404).await;
}
#[tokio::test]
async fn physical_card_quota_csrf_archive_and_migration() {
    let f = setup().await;
    let s=f.write(&f.a,"POST","/v1/spaces",json!({"slug":"auto","content":{"title":"Company","template":"Corporate","kind":"business"}}),None,201).await;
    let id = s["spaceId"].as_str().unwrap();
    let path = format!("/v1/spaces/{id}/cards");
    f.write(&f.a,"PUT",&format!("/v1/spaces/{id}/draft"),json!({"content":{"title":"Company","template":"Corporate","kind":"business"},"visibility":"public"}),Some(1),200).await;
    f.write(
        &f.a,
        "POST",
        &format!("/v1/spaces/{id}/publish"),
        json!({"expectedVersion":2}),
        None,
        200,
    )
    .await;
    let invalid = User {
        cookie: f.a.cookie.clone(),
        csrf: "bad".into(),
    };
    f.write(&invalid, "POST", &path, json!({"label":"bad"}), None, 403)
        .await;
    let mut cards = vec![];
    for i in 0..10 {
        cards.push(
            f.write(
                &f.a,
                "POST",
                &path,
                json!({"label":format!("card {i}")}),
                None,
                201,
            )
            .await["id"]
                .as_str()
                .unwrap()
                .to_owned(),
        );
    }
    f.write(&f.a, "POST", &path, json!({"label":"limit"}), None, 429)
        .await;
    let scan = format!("/v1/public/cards/{}", cards[0]);
    f.write(
        &f.a,
        "POST",
        &format!("/v1/spaces/{id}/archive"),
        json!({"expectedVersion":2}),
        None,
        204,
    )
    .await;
    f.get(None, &scan, 404).await;
    f.write(
        &f.a,
        "DELETE",
        &format!("{path}/{}", cards[0]),
        Value::Null,
        None,
        204,
    )
    .await;
    f.write(
        &f.a,
        "POST",
        &format!("/v1/spaces/{id}/restore"),
        json!({"expectedVersion":3}),
        None,
        204,
    )
    .await;
    let backup_dir = tempfile::tempdir().unwrap();
    let backup_path = backup_dir.path().join("cards.sqlite");
    ops::backup(&f._temp.path().join("db.sqlite"), &backup_path).unwrap();
    let restored_cards = backup_dir.path().join("restored.sqlite");
    ops::restore(&backup_path, &restored_cards).unwrap();
    let restored_store = Store::open(&restored_cards).unwrap();
    let first = cards[0].clone();
    assert_eq!(
        restored_store
            .run(move |c| Ok(c.query_row(
                "SELECT revoked FROM card_links WHERE id=?1",
                [first],
                |r| r.get::<_, i64>(0)
            )?))
            .await
            .unwrap(),
        1
    );
    // Original v3 databases accept migration 004.
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("v3.sqlite");
    let c = rusqlite::Connection::open(&file).unwrap();
    for sql in [
        include_str!("../migrations/001.sql"),
        include_str!("../migrations/002.sql"),
        include_str!("../migrations/003.sql"),
    ] {
        c.execute_batch(sql).unwrap();
    }
    c.pragma_update(None, "user_version", 3).unwrap();
    drop(c);
    let migrated = Store::open(&file).unwrap();
    assert_eq!(
        migrated
            .run(|c| Ok(c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?))
            .await
            .unwrap(),
        6
    );
    drop(migrated);
    let backup = root.path().join("copy.sqlite");
    ops::backup(&file, &backup).unwrap();
    let restored = root.path().join("restore.sqlite");
    ops::restore(&backup, &restored).unwrap();
    assert!(Store::open(&restored).is_ok());
}
