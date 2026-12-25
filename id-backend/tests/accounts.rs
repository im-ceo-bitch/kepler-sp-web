use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode},
};
use rusqlite::Connection;
use serde_json::{Value, json};
use spyder_id_runtime::{
    http::{StateData, router},
    ops,
    store::Store,
};
use tower::ServiceExt;

const HOST: &str = "127.0.0.1:4180";
const WEB: &str = "http://127.0.0.1:4175";
const REG: &str = "/v1/auth/register";
const LOGIN: &str = "/v1/auth/login";
const RECOVER: &str = "/v1/auth/recover";
const LOGOUT: &str = "/v1/auth/logout";
const ALL: &str = "/v1/auth/logout-all";
const DELETE: &str = "/v1/auth/delete";
const SESSION: &str = "/v1/session";
fn state(store: &Store) -> StateData {
    StateData::new(store.clone(), HOST.into(), format!("http://{HOST}"))
}
fn pilot(store: &Store) -> Router {
    router(state(store).with_web_accounts(WEB.into()).unwrap())
}
fn in_memory() -> Store {
    Store::open(std::path::Path::new(":memory:")).unwrap()
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    data: Value,
}
impl Reply {
    fn cookie(&self) -> &str {
        self.headers["set-cookie"]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
    }
    fn login(&self) -> Value {
        json!({"handle":self.data["handle"],"accessKey":self.data["accessKey"]})
    }
    fn recover(&self) -> Value {
        json!({"handle":self.data["handle"],"recoveryKey":self.data["recoveryKey"]})
    }
    fn csrf(&self) -> &str {
        self.data["csrfToken"].as_str().unwrap()
    }
}
async fn send(
    app: &Router,
    path: &str,
    origin: &str,
    credentials: Option<&str>,
    csrf: Option<&str>,
    json_body: Option<Value>,
) -> Reply {
    let mut builder = Request::builder().uri(path).header("host", HOST);
    if !origin.is_empty() {
        builder = builder.header("origin", origin)
    }
    if let Some(cookie) = credentials {
        builder = builder.header("cookie", cookie)
    }
    if let Some(token) = csrf {
        builder = builder.header("x-csrf-token", token)
    }
    let request = if let Some(data) = json_body {
        builder
            .method("POST")
            .header("content-type", "application/json")
            .body(Body::from(data.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let (head, body) = app.clone().oneshot(request).await.unwrap().into_parts();
    let body = to_bytes(body, 32768).await.unwrap();
    assert_eq!(head.headers["cache-control"], "no-store");
    if !head.status.is_success() {
        assert!(!head.headers.contains_key("set-cookie"));
    }
    let data = if body.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&body).unwrap()
    };
    Reply {
        status: head.status,
        headers: head.headers,
        data,
    }
}
async fn post(app: &Router, path: &str, session: Option<&Reply>, body: Value) -> Reply {
    send(
        app,
        path,
        WEB,
        session.map(Reply::cookie),
        session.map(Reply::csrf),
        Some(body),
    )
    .await
}
async fn get(app: &Router, path: &str, session: &Reply) -> Reply {
    send(app, path, WEB, Some(session.cookie()), None, None).await
}
fn alice() -> Value {
    json!({"handle":"aziz","title":"  Aziz  "})
}

#[tokio::test]
async fn credential_issuer_explicit_only_and_origin_restricted() {
    let db = in_memory();
    let disabled = router(state(&db));
    assert_eq!(post(&disabled, REG, None, alice()).await.status, 404);
    for bad in [
        "null",
        "http://127.0.0.1:80",
        "http://127.0.0.1:0",
        "http://127.0.0.1:123/path",
        "http://id.example.org",
        "https://id.example.org/path",
        "https://user@example.org",
        "https://foo..org",
        "http://localhost:5000",
    ] {
        assert!(state(&db).with_web_accounts(bad.to_string()).is_err());
    }
    let app = pilot(&db);
    for origin in [
        "",
        "null",
        "https://id.example.org",
        "http://127.0.0.1:4180",
    ] {
        assert_eq!(
            send(&app, REG, origin, None, None, Some(alice()))
                .await
                .status,
            403
        );
    }
    for body in [
        json!({"handle":"ceo","title":"test"}),
        json!({"handle":"user","title":" "}),
        json!({"handle":"user","title":"Alice","accessKey":"x"}),
        json!({"handle":"aziz","title":"X\nY"}),
    ] {
        assert_eq!(post(&app, REG, None, body).await.status, 422);
    }
    let secure = router(
        state(&db)
            .with_web_accounts("https://id.example.org".into())
            .unwrap(),
    );
    let result = send(
        &secure,
        REG,
        "https://id.example.org",
        None,
        None,
        Some(alice()),
    )
    .await;
    assert_eq!(result.status, 200);
    let header = result.headers["set-cookie"].to_str().unwrap();
    assert!(header.starts_with("__Host-spyder_session="));
    assert!(header.contains("; Path=/; Secure; HttpOnly; SameSite=Strict"));
    assert!(!header.contains("Domain"));
    assert_eq!(get(&app, SESSION, &result).await.status, 401);
}

#[tokio::test]
async fn register_private_draft_secret_hashes_and_session_boundaries() {
    let db = in_memory();
    let app = pilot(&db);
    let result = post(&app, REG, None, alice()).await;
    assert_eq!(result.status, 200);
    let header = result.headers["set-cookie"].to_str().unwrap();
    assert!(header.starts_with("spyder_local_session_4175="));
    assert!(header.contains("; Path=/v1; HttpOnly; SameSite=Strict; Max-Age=86400"));
    assert_ne!(result.data["accessKey"], result.data["recoveryKey"]);
    let (a, r) = db
        .run(|c| {
            Ok(c.query_row(
                "SELECT access_hash,recovery_hash FROM local_credentials",
                [],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )?)
        })
        .await
        .unwrap();
    for key in ["accessKey", "recoveryKey"] {
        let value = result.data[key].as_str().unwrap();
        assert!(spyder_id_runtime::store::valid_token(value));
        assert_ne!(value, a);
        assert_ne!(value, r);
        assert!(!header.contains(value));
    }
    let session = get(&app, SESSION, &result).await;
    assert_eq!(session.status, 200);
    assert_eq!(session.data["handle"], "aziz");
    assert_eq!(session.data["userId"], result.data["userId"]);
    assert_eq!(session.csrf(), result.csrf());
    assert_eq!(session.data.as_object().unwrap().len(), 3);
    let spaces = get(&app, "/v1/spaces", &result).await;
    assert_eq!(spaces.data.as_array().unwrap().len(), 1);
    let id = spaces.data[0]["spaceId"].as_str().unwrap();
    let draft = get(&app, &format!("/v1/spaces/{id}/draft"), &result).await;
    assert_eq!(draft.data["draft"]["visibility"], "private");
    assert_eq!(draft.data["draft"]["content"]["title"], "Aziz");
    assert_eq!(draft.data["draft"]["content"]["kind"], "personal");
    assert_eq!(get(&app, "/v1/public/aziz", &result).await.status, 404);
    for (path, body) in [
        (REG, alice()),
        (LOGIN, result.login()),
        (RECOVER, result.recover()),
    ] {
        assert_eq!(post(&app, path, Some(&result), body).await.status, 409);
    }
    assert_eq!(post(&app, REG, None, alice()).await.status, 409);
    let duplicate = format!("{}; {}", result.cookie(), result.cookie());
    assert_eq!(
        send(&app, SESSION, WEB, Some(&duplicate), None, None)
            .await
            .status,
        401
    );
    assert_eq!(
        send(
            &app,
            LOGIN,
            WEB,
            Some(&duplicate),
            None,
            Some(result.login())
        )
        .await
        .status,
        401
    );
}

#[tokio::test]
async fn recovery_is_atomic_single_use_and_rotates_both_keys() {
    let db = in_memory();
    let app = pilot(&db);
    let first = post(&app, REG, None, alice()).await;
    let second = post(&app, LOGIN, None, first.login()).await;
    assert_eq!(second.status, 200);
    assert_ne!(first.cookie(), second.cookie());
    assert_ne!(first.csrf(), second.csrf());
    assert_eq!(second.data.as_object().unwrap().len(), 3);
    assert_eq!(
        post(
            &app,
            LOGIN,
            None,
            json!({"handle":"aziz","accessKey":first.data["recoveryKey"]})
        )
        .await
        .status,
        401
    );
    assert_eq!(
        post(
            &app,
            RECOVER,
            None,
            json!({"handle":"aziz","recoveryKey":first.data["accessKey"]})
        )
        .await
        .status,
        401
    );
    let (a, b) = tokio::join!(
        post(&app, RECOVER, None, first.recover()),
        post(&app, RECOVER, None, first.recover())
    );
    let (ok, bad) = if a.status == 200 { (a, b) } else { (b, a) };
    assert_eq!(ok.status, 200);
    assert_eq!(bad.status, 401);
    for key in ["accessKey", "recoveryKey"] {
        assert_ne!(first.data[key], ok.data[key]);
    }
    assert_eq!(first.data["userId"], ok.data["userId"]);
    for old in [&first, &second] {
        assert_eq!(get(&app, SESSION, old).await.status, 401);
    }
    assert_eq!(post(&app, LOGIN, None, first.login()).await.status, 401);
    assert_eq!(post(&app, RECOVER, None, first.recover()).await.status, 401);
    assert_eq!(post(&app, LOGIN, None, ok.login()).await.status, 200);
}

#[tokio::test]
async fn single_and_global_logout_require_correct_csrf_and_revoke_tokens() {
    let app = pilot(&in_memory());
    let a = post(&app, REG, None, alice()).await;
    let b = post(&app, LOGIN, None, a.login()).await;
    assert_eq!(
        send(
            &app,
            LOGOUT,
            WEB,
            Some(a.cookie()),
            Some(b.csrf()),
            Some(json!({}))
        )
        .await
        .status,
        403
    );
    assert_eq!(
        send(
            &app,
            ALL,
            "",
            Some(b.cookie()),
            Some(b.csrf()),
            Some(json!({}))
        )
        .await
        .status,
        403
    );
    let out = post(&app, LOGOUT, Some(&a), json!({})).await;
    assert_eq!(out.status, 204);
    assert!(
        out.headers["set-cookie"]
            .to_str()
            .unwrap()
            .contains("Max-Age=0")
    );
    assert_eq!(get(&app, SESSION, &a).await.status, 401);
    assert_eq!(get(&app, SESSION, &b).await.status, 200);
    let c = post(&app, LOGIN, Some(&a), a.login()).await;
    assert_eq!(c.status, 200);
    assert_eq!(post(&app, ALL, Some(&b), json!({})).await.status, 204);
    for old in [&b, &c] {
        assert_eq!(get(&app, SESSION, old).await.status, 401);
    }
}

#[tokio::test]
async fn deletion_requires_secret_and_reserves_old_handle() {
    let db = in_memory();
    let app = pilot(&db);
    let a = post(&app, REG, None, alice()).await;
    let b = post(&app, LOGIN, None, a.login()).await;
    let foreign = post(&app, REG, None, json!({"handle":"other","title":"Other"})).await;
    let p = db
        .principal(a.cookie().split_once('=').unwrap().1.into())
        .await
        .unwrap();
    db.put_media(p, vec![1, 2, 3]).await.unwrap();
    db.run(|c|{
        c.execute_batch("INSERT INTO publications SELECT space_id,version,content,'public' FROM drafts;
        INSERT INTO space_members SELECT s.id,a.id,1,0,0 FROM spaces s CROSS JOIN accounts a WHERE s.owner_id<>a.id;")?;
        Ok(())
    }).await.unwrap();
    assert_eq!(get(&app, "/v1/public/aziz", &a).await.status, 200);
    for body in [
        foreign.login(),
        json!({"handle":"aziz","accessKey":foreign.data["accessKey"]}),
    ] {
        assert_eq!(post(&app, DELETE, Some(&a), body).await.status, 403);
    }
    assert_eq!(
        send(&app, DELETE, WEB, Some(a.cookie()), None, Some(a.login()))
            .await
            .status,
        403
    );
    assert_eq!(post(&app, DELETE, Some(&a), a.login()).await.status, 204);
    for old in [&a, &b] {
        assert_eq!(get(&app, SESSION, old).await.status, 401);
    }
    assert_eq!(get(&app, "/v1/public/aziz", &foreign).await.status, 404);
    assert_eq!(get(&app, "/v1/public/other", &foreign).await.status, 200);
    assert_eq!(post(&app, LOGIN, None, a.login()).await.status, 401);
    assert_eq!(post(&app, RECOVER, None, a.recover()).await.status, 401);
    assert_eq!(post(&app, REG, None, alice()).await.status, 409);
    db.run(|c| {
        for table in [
            "local_credentials",
            "drafts",
            "publications",
            "space_members",
            "spaces",
            "sessions",
            "media",
        ] {
            let n: i64 = c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))?;
            assert_eq!(n, if table == "media" { 0 } else { 1 });
        }
        Ok(())
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn migration_from_v1_preserves_imported_accounts_without_issuing_local_access() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("v1.sqlite");
    let db = Connection::open(&file).unwrap();
    db.execute_batch(include_str!("../migrations/001.sql"))
        .unwrap();
    db.pragma_update(None, "user_version", 1).unwrap();
    db.execute("INSERT INTO accounts VALUES('legacy','aziz',1)", [])
        .unwrap();
    drop(db);
    let restored = root.path().join("restored.sqlite");
    ops::restore(&file, &restored).unwrap();
    let db = Store::open(&restored).unwrap();
    let app = pilot(&db);
    assert_eq!(post(&app, REG, None, alice()).await.status, 409);
    assert_eq!(
        post(
            &app,
            LOGIN,
            None,
            json!({"handle":"aziz","accessKey":"a".repeat(64)})
        )
        .await
        .status,
        401
    );
    assert!(db.issue("legacy".into(), 3600).await.is_ok());
    assert_eq!(
        db.run(|c| Ok(c.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))?))
            .await
            .unwrap(),
        4
    );
    assert!(Store::open(&restored).is_ok());
}

#[tokio::test]
async fn credential_requests_are_rate_limited() {
    let app = pilot(&in_memory());
    let mut blocked = false;
    for _ in 0..40 {
        let r = post(
            &app,
            LOGIN,
            None,
            json!({"handle":"missing","accessKey":"b".repeat(64)}),
        )
        .await;
        if r.status == 429 {
            assert_eq!(r.headers["retry-after"], "1");
            blocked = true;
            break;
        }
        assert_eq!(r.status, 401);
    }
    assert!(blocked);
}

#[tokio::test]
async fn racing_registrations_and_backup_restore_keep_one_identity() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("account.sqlite");
    let db = Store::open(&db_path).unwrap();
    let app = pilot(&db);
    let (a, b) = tokio::join!(
        post(&app, REG, None, alice()),
        post(&app, REG, None, alice())
    );
    let (ok, bad) = if a.status == 200 { (a, b) } else { (b, a) };
    assert_eq!(ok.status, 200);
    assert_eq!(bad.status, 409);
    assert_eq!(
        get(&app, "/v1/spaces", &ok)
            .await
            .data
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let snapshot = dir.path().join("backup.sqlite");
    let restored_path = dir.path().join("restored.sqlite");
    ops::backup(&db_path, &snapshot).unwrap();
    ops::restore(&snapshot, &restored_path).unwrap();
    let copy = pilot(&Store::open(&restored_path).unwrap());
    assert_eq!(get(&copy, SESSION, &ok).await.status, 401);
    assert_eq!(get(&app, SESSION, &ok).await.status, 200);
    let signed_in = post(&copy, LOGIN, None, ok.login()).await;
    assert_eq!(signed_in.status, 200);
    assert_eq!(signed_in.data["userId"], ok.data["userId"]);
    assert_eq!(post(&copy, RECOVER, None, ok.recover()).await.status, 200);
    assert_eq!(get(&copy, SESSION, &signed_in).await.status, 401);
}

#[tokio::test]
async fn account_session_ceiling_does_not_lock_out_recovery() {
    let app = pilot(&in_memory());
    let first = post(&app, REG, None, alice()).await;
    for _ in 1..16 {
        assert_eq!(post(&app, LOGIN, None, first.login()).await.status, 200);
    }
    assert_eq!(post(&app, LOGIN, None, first.login()).await.status, 429);
    let recovered = post(&app, RECOVER, None, first.recover()).await;
    assert_eq!(recovered.status, 200);
    assert_eq!(get(&app, SESSION, &first).await.status, 401);
    assert_eq!(post(&app, LOGIN, None, recovered.login()).await.status, 200);
}

#[test]
fn incomplete_v2_is_not_accepted_as_a_restorable_backup() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("incomplete.sqlite");
    let output = dir.path().join("restore.sqlite");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(include_str!("../migrations/001.sql"))
        .unwrap();
    db.pragma_update(None, "user_version", 2).unwrap();
    drop(db);
    assert!(Store::open(&path).is_err());
    assert!(ops::restore(&path, &output).is_err());
    assert!(!output.exists());
}
