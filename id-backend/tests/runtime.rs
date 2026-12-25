use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode},
};
use serde_json::{Value, json};
use spyder_id_runtime::{
    error::Failure,
    http::{StateData, canonical_image, router},
    model, ops,
    store::{Store, now},
};
use std::{io::Cursor, path::PathBuf};
use tempfile::TempDir;
use tower::ServiceExt;

const HOST: &str = "127.0.0.1:4180";
const ORIGIN: &str = "http://127.0.0.1:4180";
struct Fixture {
    _dir: TempDir,
    db: PathBuf,
    store: Store,
    app: Router,
    alice: String,
    bob: String,
}
async fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("app.sqlite");
    let store = Store::open(&db).unwrap();
    for (u, h, s, slug, title) in [
        ("user-a", "aziz", "a", "personal", "Aziz"),
        ("user-b", "umar", "b", "business", "Umar Auto"),
        ("user-a", "aziz", "a2", "work", "Work"),
    ] {
        store
            .provision(u.into(), h.into(), s.into(), slug.into(), title.into())
            .await
            .unwrap();
    }
    let alice = store.issue("user-a".into(), 3600).await.unwrap();
    let bob = store.issue("user-b".into(), 3600).await.unwrap();
    let app = router(StateData::new(store.clone(), HOST.into(), ORIGIN.into()));
    Fixture {
        _dir: dir,
        db,
        store,
        app,
        alice,
        bob,
    }
}
struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}
impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }
}
async fn send(
    app: &Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    extra: &[(&str, &str)],
    body: Body,
) -> Reply {
    let mut b = Request::builder().method(method).uri(path);
    if !extra.iter().any(|(k, _)| k.eq_ignore_ascii_case("host")) {
        b = b.header("host", HOST)
    }
    if let Some(token) = token {
        b = b.header("cookie", format!("__Host-spyder_session={token}"))
    }
    for (k, v) in extra {
        b = b.header(*k, *v)
    }
    let response = app.clone().oneshot(b.body(body).unwrap()).await.unwrap();
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert!(response.headers().contains_key("x-request-id"));
    assert_eq!(response.headers()["x-content-type-options"], "nosniff");
    assert_eq!(response.headers()["referrer-policy"], "no-referrer");
    assert!(
        !response
            .headers()
            .contains_key("access-control-allow-origin")
    );
    let (parts, body) = response.into_parts();
    Reply {
        status: parts.status,
        headers: parts.headers,
        body: to_bytes(body, 3_000_000).await.unwrap().to_vec(),
    }
}
async fn get(app: &Router, path: &str, token: Option<&str>) -> Reply {
    send(app, "GET", path, token, &[], Body::empty()).await
}
async fn csrf(app: &Router, token: &str) -> String {
    let r = get(app, "/v1/session", Some(token)).await;
    assert_eq!(r.status, 200);
    r.json()["csrfToken"].as_str().unwrap().into()
}
async fn write(
    app: &Router,
    method: &str,
    path: &str,
    token: &str,
    csrf: &str,
    etag: Option<&str>,
    data: Value,
) -> Reply {
    let mut headers = vec![
        ("origin", ORIGIN),
        ("x-csrf-token", csrf),
        ("content-type", "application/json"),
    ];
    if let Some(etag) = etag {
        headers.push(("if-match", etag))
    }
    send(
        app,
        method,
        path,
        Some(token),
        &headers,
        Body::from(data.to_string()),
    )
    .await
}
fn input(title: &str, visibility: &str) -> Value {
    json!({"content":{"title":title,"template":"Executive","bio":"Test bio"},"visibility":visibility})
}
async fn save(f: &Fixture, s: &str, tag: &str, title: &str, vis: &str, csrf: &str) -> Reply {
    write(
        &f.app,
        "PUT",
        &format!("/v1/spaces/{s}/draft"),
        &f.alice,
        csrf,
        Some(tag),
        input(title, vis),
    )
    .await
}
async fn publish(f: &Fixture, s: &str, v: i64, csrf: &str) -> Reply {
    write(
        &f.app,
        "POST",
        &format!("/v1/spaces/{s}/publish"),
        &f.alice,
        csrf,
        None,
        json!({"expectedVersion":v}),
    )
    .await
}
#[tokio::test]
async fn authorization_boundaries_and_uniform_not_found() {
    let f = fixture().await;
    assert_eq!(get(&f.app, "/v1/session", None).await.status, 401);
    let a = get(&f.app, "/v1/session", Some(&f.alice)).await.json();
    assert_eq!(a["handle"], "aziz");
    assert_eq!(a["userId"], "user-a");
    assert_eq!(
        get(&f.app, "/v1/spaces", Some(&f.alice))
            .await
            .json()
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        get(&f.app, "/v1/spaces", Some(&f.bob))
            .await
            .json()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let hidden = get(&f.app, "/v1/spaces/a/draft", Some(&f.bob)).await;
    let absent = get(&f.app, "/v1/spaces/nope/draft", Some(&f.bob)).await;
    assert_eq!(hidden.status, 404);
    assert_eq!(hidden.body, absent.body);
    assert_eq!(
        get(&f.app, "/v1/public/aziz", Some(&f.alice)).await.status,
        404
    );
    let foreign = send(
        &f.app,
        "GET",
        "/v1/session",
        Some(&f.alice),
        &[("host", "ceo.spyder.ac")],
        Body::empty(),
    )
    .await;
    assert_eq!(foreign.status, 421);
    assert_eq!(get(&f.app, "/health/ready", None).await.status, 200);
    let csrf = csrf(&f.app, &f.bob).await;
    assert_eq!(
        write(
            &f.app,
            "PUT",
            "/v1/spaces/a/draft",
            &f.bob,
            &csrf,
            Some("\"v1\""),
            input("x", "public")
        )
        .await
        .status,
        404
    );
}
#[tokio::test]
async fn csrf_origin_duplicate_cookie_and_version_required() {
    let f = fixture().await;
    let token = csrf(&f.app, &f.alice).await;
    let path = "/v1/spaces/a/draft";
    for headers in [
        vec![("origin", ORIGIN), ("x-csrf-token", "wrong")],
        vec![
            ("origin", "https://evil.invalid"),
            ("x-csrf-token", token.as_str()),
        ],
        vec![("x-csrf-token", token.as_str())],
    ] {
        let mut h = headers;
        h.extend([("if-match", "\"v1\""), ("content-type", "application/json")]);
        assert_eq!(
            send(
                &f.app,
                "PUT",
                path,
                Some(&f.alice),
                &h,
                Body::from(input("x", "public").to_string())
            )
            .await
            .status,
            403
        );
    }
    let mixed = format!("__Host-spyder_session={}", f.bob);
    assert_eq!(
        send(
            &f.app,
            "GET",
            "/v1/session",
            Some(&f.alice),
            &[("cookie", &mixed)],
            Body::empty()
        )
        .await
        .status,
        401
    );
    assert_eq!(
        write(
            &f.app,
            "PUT",
            path,
            &f.alice,
            &token,
            None,
            input("x", "public")
        )
        .await
        .status,
        428
    );
    assert_eq!(
        write(
            &f.app,
            "PUT",
            path,
            &f.alice,
            &token,
            Some("W/\"v1\""),
            input("x", "public")
        )
        .await
        .status,
        422
    );
    assert_eq!(
        get(&f.app, path, Some(&f.alice)).await.headers["etag"],
        "\"v1\""
    );
}
#[tokio::test]
async fn publication_snapshot_default_unlisted_private_and_replay() {
    let f = fixture().await;
    let token = csrf(&f.app, &f.alice).await;
    let saved = save(&f, "a", "\"v1\"", "Visible", "public", &token).await;
    assert_eq!(saved.status, 200);
    assert_eq!(saved.headers["etag"], "\"v2\"");
    assert_eq!(get(&f.app, "/v1/public/aziz", None).await.status, 404);
    let p = publish(&f, "a", 2, &token).await;
    assert_eq!(p.json(), json!({"version":2,"visibility":"public"}));
    assert_eq!(p.body, publish(&f, "a", 2, &token).await.body);
    let p = get(&f.app, "/v1/public/aziz", None).await;
    assert_eq!(
        p.json(),
        json!({"handle":"aziz","space":"personal","content":{"title":"Visible","template":"Executive","bio":"Test bio"}})
    );
    assert_eq!(
        save(&f, "a", "\"v2\"", "Draft only", "private", &token)
            .await
            .status,
        200
    );
    assert_eq!(
        get(&f.app, "/v1/public/aziz", None).await.json()["content"]["title"],
        "Visible"
    );
    assert_eq!(publish(&f, "a", 2, &token).await.status, 409);
    assert_eq!(publish(&f, "a", 3, &token).await.status, 200);
    assert_eq!(get(&f.app, "/v1/public/aziz", None).await.status, 404);
    assert_eq!(
        get(&f.app, "/v1/public/aziz?space=personal", None)
            .await
            .status,
        404
    );
    assert_eq!(
        save(&f, "a2", "\"v1\"", "By link", "unlisted", &token)
            .await
            .status,
        200
    );
    assert_eq!(publish(&f, "a2", 2, &token).await.status, 200);
    assert_eq!(get(&f.app, "/v1/public/aziz", None).await.status, 404);
    assert_eq!(
        get(&f.app, "/v1/public/aziz?space=work", None).await.status,
        200
    );
    // Reopen same database; data is persisted and no blockchain client runs.
    let reopened = Store::open(&f.db).unwrap();
    assert_eq!(
        reopened
            .published("aziz".into(), Some("work".into()))
            .await
            .unwrap()
            .content
            .title,
        "By link"
    );
}
#[tokio::test]
async fn concurrent_compare_and_swap_only_one_writer_succeeds() {
    let f = fixture().await;
    let token = csrf(&f.app, &f.alice).await;
    let (a, b) = tokio::join!(
        save(&f, "a", "\"v1\"", "Writer A", "public", &token),
        save(&f, "a", "\"v1\"", "Writer B", "public", &token)
    );
    let mut statuses = [a.status.as_u16(), b.status.as_u16()];
    statuses.sort();
    assert_eq!(statuses, [200, 412]);
    let current = get(&f.app, "/v1/spaces/a/draft", Some(&f.alice)).await;
    assert_eq!(current.headers["etag"], "\"v2\"");
    assert_eq!(current.json()["version"], 2);
    let draft = current.json()["draft"].clone();
    let replay = write(
        &f.app,
        "PUT",
        "/v1/spaces/a/draft",
        &f.alice,
        &token,
        Some("\"v2\""),
        draft,
    )
    .await;
    assert_eq!(replay.headers["etag"], "\"v2\"");
}
#[tokio::test]
async fn membership_specific_permissions_and_revocation() {
    let f = fixture().await;
    f.store
        .run(|c| {
            c.execute("INSERT INTO space_members VALUES('a','user-b',1,0,0)", [])?;
            Ok(())
        })
        .await
        .unwrap();
    let t = csrf(&f.app, &f.bob).await;
    assert_eq!(
        get(&f.app, "/v1/spaces/a/draft", Some(&f.bob)).await.status,
        200
    );
    assert_eq!(
        write(
            &f.app,
            "PUT",
            "/v1/spaces/a/draft",
            &f.bob,
            &t,
            Some("\"v1\""),
            input("x", "public")
        )
        .await
        .status,
        403
    );
    assert_eq!(
        write(
            &f.app,
            "POST",
            "/v1/spaces/a/publish",
            &f.bob,
            &t,
            None,
            json!({"expectedVersion":1})
        )
        .await
        .status,
        403
    );
    let p = f.store.principal(f.bob.clone()).await.unwrap();
    f.store
        .run(|c| {
            c.execute(
                "DELETE FROM space_members WHERE space_id='a' AND user_id='user-b'",
                [],
            )?;
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(
        f.store.draft(p.clone(), "a".into()).await.unwrap_err().0,
        404
    );
    f.store.revoke_all("user-b".into()).await.unwrap();
    assert_eq!(f.store.draft(p, "b".into()).await.unwrap_err().0, 401);
    assert_eq!(get(&f.app, "/v1/session", Some(&f.bob)).await.status, 401);
}
#[tokio::test]
async fn invalid_payload_and_bounded_body() {
    let f = fixture().await;
    let t = csrf(&f.app, &f.alice).await;
    for invalid in [
        input("", "public"),
        input("x", "bad"),
        input(&"x".repeat(121), "public"),
        json!({"content":{"title":"A","template":"unknown"},"visibility":"public"}),
        json!({"content":{"title":"A","template":"Pure","bio":null},"visibility":"public"}),
        json!({"content":{"title":"A","template":"Pure","privateKey":"x"},"visibility":"public"}),
    ] {
        assert_eq!(
            write(
                &f.app,
                "PUT",
                "/v1/spaces/a/draft",
                &f.alice,
                &t,
                Some("\"v1\""),
                invalid
            )
            .await
            .status,
            422
        );
    }
    assert_eq!(
        send(
            &f.app,
            "PUT",
            "/v1/spaces/a/draft",
            Some(&f.alice),
            &[
                ("content-type", "application/json"),
                ("origin", ORIGIN),
                ("x-csrf-token", &t),
                ("if-match", "\"v1\"")
            ],
            Body::from(vec![b'x'; 132_000])
        )
        .await
        .status,
        413
    );
    assert_eq!(get(&f.app, "/v1/public/id", None).await.status, 404);
    assert_eq!(
        get(&f.app, "/v1/public/aziz?space=work&space=personal", None)
            .await
            .status,
        404
    );
}
fn png() -> Vec<u8> {
    let mut cursor = Cursor::new(vec![]);
    image::DynamicImage::new_rgba8(8, 8)
        .write_to(&mut cursor, image::ImageFormat::Png)
        .unwrap();
    cursor.into_inner()
}
#[tokio::test]
async fn private_upload_checks_owner_canonical_type_deletion_and_quota() {
    let f = fixture().await;
    let token = csrf(&f.app, &f.alice).await;
    let headers = [
        ("content-type", "application/octet-stream"),
        ("origin", ORIGIN),
        ("x-csrf-token", token.as_str()),
    ];
    let bad = send(
        &f.app,
        "POST",
        "/v1/media",
        Some(&f.alice),
        &headers,
        Body::from("<svg/>"),
    )
    .await;
    assert_eq!(bad.status, 422);
    let good = send(
        &f.app,
        "POST",
        "/v1/media",
        Some(&f.alice),
        &headers,
        Body::from(png()),
    )
    .await;
    assert_eq!(good.status, 201);
    let path = format!("/v1/media/{}", good.json()["id"].as_str().unwrap());
    let got = get(&f.app, &path, Some(&f.alice)).await;
    assert_eq!(got.status, 200);
    assert_eq!(got.headers["content-type"], "image/png");
    assert_eq!(got.body, canonical_image(&png()).unwrap());
    assert_eq!(get(&f.app, &path, Some(&f.bob)).await.status, 404);
    assert_eq!(get(&f.app, &path, None).await.status, 401);
    let p = f.store.principal(f.alice.clone()).await.unwrap();
    for _ in 0..15 {
        f.store.put_media(p.clone(), png()).await.unwrap();
    }
    assert_eq!(
        f.store.put_media(p.clone(), png()).await.unwrap_err().0,
        429
    );
    assert_eq!(
        send(
            &f.app,
            "DELETE",
            &path,
            Some(&f.alice),
            &headers,
            Body::empty()
        )
        .await
        .status,
        204
    );
    assert_eq!(get(&f.app, &path, Some(&f.alice)).await.status, 404);
    assert!(f.store.put_media(p, png()).await.is_ok());
}
#[tokio::test]
async fn maintenance_expiry_and_atomic_job_due() {
    let f = fixture().await;
    let p = f.store.principal(f.alice.clone()).await.unwrap();
    let id = f.store.put_media(p, png()).await.unwrap();
    let now = now();
    f.store
        .run(move |c| {
            c.execute("UPDATE sessions SET expires_at=?1", [now])?;
            c.execute("UPDATE media SET expires_at=?1", [now])?;
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(get(&f.app, "/v1/session", Some(&f.alice)).await.status, 401);
    assert!(f.store.maintenance().await.unwrap());
    assert!(!f.store.maintenance().await.unwrap());
    let (s, m, r) = f
        .store
        .run(|c| {
            Ok((
                c.query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, i64>(0))?,
                c.query_row("SELECT count(*) FROM media", [], |r| r.get::<_, i64>(0))?,
                c.query_row("SELECT runs FROM jobs", [], |r| r.get::<_, i64>(0))?,
            ))
        })
        .await
        .unwrap();
    assert_eq!((s, m, r), (0, 0, 1));
    assert!(!id.is_empty());
}
#[tokio::test]
async fn backup_restore_keeps_publications_revokes_sessions_and_never_overwrites() {
    let f = fixture().await;
    let t = csrf(&f.app, &f.alice).await;
    save(&f, "a", "\"v1\"", "Backup me", "public", &t).await;
    publish(&f, "a", 2, &t).await;
    let snapshot = f._dir.path().join("backup.sqlite");
    let restored = f._dir.path().join("restored.sqlite");
    ops::backup(&f.db, &snapshot).unwrap();
    assert!(ops::backup(&f.db, &snapshot).is_err());
    ops::restore(&snapshot, &restored).unwrap();
    assert!(ops::restore(&snapshot, &restored).is_err());
    let copy = Store::open(&restored).unwrap();
    assert_eq!(
        copy.published("aziz".into(), None)
            .await
            .unwrap()
            .content
            .title,
        "Backup me"
    );
    assert_eq!(copy.principal(f.alice.clone()).await.unwrap_err().0, 401);
    assert!(f.store.principal(f.alice.clone()).await.is_ok());
}
#[tokio::test]
async fn future_schema_is_rejected_and_reserved_handles_not_provisioned() {
    let f = fixture().await;
    assert!(!model::handle("ceo"));
    assert!(!model::handle("a.b"));
    assert!(model::handle("a-z"));
    let x = f
        .store
        .provision(
            "u".into(),
            "network".into(),
            "s".into(),
            "p".into(),
            "x".into(),
        )
        .await;
    assert_eq!(x.unwrap_err().0, Failure::INVALID.0);
    let db = f._dir.path().join("future.sqlite");
    let c = rusqlite::Connection::open(&db).unwrap();
    c.pragma_update(None, "user_version", 99).unwrap();
    drop(c);
    assert!(Store::open(&db).is_err());
}
#[tokio::test]
async fn request_rate_limit_and_metrics() {
    let f = fixture().await;
    let mut limited = false;
    for _ in 0..300 {
        let response = get(&f.app, "/health/live", None).await;
        if response.status == 429 {
            assert_eq!(response.headers["retry-after"], "1");
            limited = true;
            break;
        }
    }
    assert!(limited);
}
#[tokio::test]
async fn account_rate_limit_does_not_starve_other_account() {
    let f = fixture().await;
    let mut limited = false;
    for _ in 0..100 {
        let r = get(&f.app, "/v1/session", Some(&f.alice)).await;
        if r.status == 429 {
            limited = true;
            break;
        }
    }
    assert!(limited);
    assert_eq!(get(&f.app, "/v1/session", Some(&f.bob)).await.status, 200);
}
#[test]
fn browser_and_server_share_handle_reservations() {
    let js = include_str!("../../id-web/src/core/routes.mjs");
    let list = js
        .split("export const reservedHandles = Object.freeze([")
        .nth(1)
        .unwrap()
        .split("]);")
        .next()
        .unwrap();
    let mut web: Vec<&str> = list.split('\'').skip(1).step_by(2).collect();
    let mut server = model::RESERVED.to_vec();
    web.sort_unstable();
    server.sort_unstable();
    assert_eq!(web, server);
}
