use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use p256::ecdsa::{Signature, SigningKey, signature::Signer};
use serde_json::{Value, json};
use spyder_id_runtime::{
    http::{StateData, router},
    ops,
    store::Store,
};
use tower::ServiceExt;

const HOST: &str = "127.0.0.1:4217";
const ORIGIN: &str = "http://127.0.0.1:4217";
fn hex(b: &[u8]) -> String {
    b.iter().map(|v| format!("{v:02x}")).collect()
}
struct User {
    token: String,
    csrf: String,
}
async fn account(store: &Store, name: &str) -> User {
    store
        .provision(
            name.into(),
            name.into(),
            name.into(),
            "personal".into(),
            name.into(),
        )
        .await
        .unwrap();
    let token = store.issue(name.into(), 3600).await.unwrap();
    let principal = store.principal(token.clone()).await.unwrap();
    User {
        csrf: Store::csrf(&principal, &token),
        token,
    }
}
async fn call(
    app: &Router,
    user: Option<&User>,
    method: &str,
    path: &str,
    body: Value,
    csrf: bool,
) -> (u16, Value) {
    let mut req = Request::builder()
        .method(method)
        .uri(path)
        .header("host", HOST)
        .header("content-type", "application/json");
    if let Some(u) = user {
        req = req
            .header("cookie", format!("__Host-spyder_session={}", u.token))
            .header("origin", ORIGIN);
        if csrf {
            req = req.header("x-csrf-token", &u.csrf);
        }
    }
    let r = app
        .clone()
        .oneshot(req.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap();
    assert_eq!(r.headers()["cache-control"], "no-store");
    let status = r.status().as_u16();
    let data = to_bytes(r.into_body(), 131072).await.unwrap();
    (status, serde_json::from_slice(&data).unwrap_or(Value::Null))
}
fn sign(key: &SigningKey, proof: &Value) -> String {
    let values = json!([
        proof["protocol"],
        proof["receiptId"],
        proof["handle"],
        proof["scope"],
        proof["business"],
        proof["space"],
        proof["digest"],
        proof["bytes"],
        proof["createdAt"],
        proof["publicKey"]
    ]);
    let signature: Signature = key.sign(&serde_json::to_vec(&values).unwrap());
    hex(&signature.to_bytes())
}
#[tokio::test]
async fn signature_challenge_expiration_csrf_quota_and_restore() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("db.sqlite");
    let store = Store::open(&path).unwrap();
    let a = account(&store, "aziz").await;
    let app = router(StateData::new(store.clone(), HOST.into(), ORIGIN.into()));
    // Fixed test-only key; real browser uses secure random keys.
    let key = SigningKey::from_slice(&[7; 32]).unwrap();
    let pubkey = hex(key.verifying_key().to_encoded_point(false).as_bytes());
    let input = json!({"label":"Test","digest":"a".repeat(64),"bytes":25,"publicKey":pubkey,"spaceId":null,"requestId":null});
    assert_eq!(
        call(
            &app,
            Some(&a),
            "POST",
            "/v1/signatures",
            input.clone(),
            false
        )
        .await
        .0,
        403
    );
    let mut invalid = input.clone();
    invalid["publicKey"] = json!("04".to_owned() + &"00".repeat(64));
    assert_eq!(
        call(&app, Some(&a), "POST", "/v1/signatures", invalid, true)
            .await
            .0,
        422
    );
    let (status, proof) = call(
        &app,
        Some(&a),
        "POST",
        "/v1/signatures",
        input.clone(),
        true,
    )
    .await;
    assert_eq!(status, 201);
    let rid = proof["receiptId"].as_str().unwrap().to_owned();
    let complete = format!("/v1/signatures/{rid}/complete");
    let public = format!("/v1/public/signatures/{rid}");
    assert_eq!(
        call(&app, None, "GET", &public, Value::Null, false).await.0,
        404
    );
    store
        .run(|c| {
            c.execute("UPDATE signature_receipts SET expires_at=0", [])?;
            Ok(())
        })
        .await
        .unwrap();
    let signature = sign(&key, &proof);
    assert_eq!(
        call(
            &app,
            Some(&a),
            "POST",
            &complete,
            json!({"signature":signature}),
            true
        )
        .await
        .0,
        409
    );
    for _ in 0..8 {
        assert_eq!(
            call(
                &app,
                Some(&a),
                "POST",
                "/v1/signatures",
                input.clone(),
                true
            )
            .await
            .0,
            201
        );
    }
    assert_eq!(
        call(
            &app,
            Some(&a),
            "POST",
            "/v1/signatures",
            input.clone(),
            true
        )
        .await
        .0,
        429
    );
    store
        .run(|c| {
            c.execute("UPDATE signature_receipts SET expires_at=0", [])?;
            Ok(())
        })
        .await
        .unwrap();
    let (status, proof) = call(&app, Some(&a), "POST", "/v1/signatures", input, true).await;
    assert_eq!(status, 201);
    let rid = proof["receiptId"].as_str().unwrap();
    let complete = format!("/v1/signatures/{rid}/complete");
    let public = format!("/v1/public/signatures/{rid}");
    assert_eq!(
        call(
            &app,
            Some(&a),
            "POST",
            &complete,
            json!({"signature":sign(&key,&proof)}),
            true
        )
        .await
        .0,
        200
    );
    assert_eq!(
        call(
            &app,
            Some(&a),
            "DELETE",
            &format!("/v1/signatures/{rid}"),
            Value::Null,
            true
        )
        .await
        .0,
        204
    );
    let (status, revoked) = call(&app, None, "GET", &public, Value::Null, false).await;
    assert_eq!(status, 200);
    assert!(revoked["revokedAt"].is_i64());
    let backup = temp.path().join("backup.sqlite");
    let restored = temp.path().join("restored.sqlite");
    ops::backup(&path, &backup).unwrap();
    ops::restore(&backup, &restored).unwrap();
    let restored = Store::open(&restored).unwrap();
    assert!(restored.principal(a.token).await.is_err());
    let restored = router(StateData::new(restored, HOST.into(), ORIGIN.into()));
    assert_eq!(
        call(&restored, None, "GET", &public, Value::Null, false).await,
        (200, revoked)
    );
}
#[test]
fn signature_migration_preserves_version_four_card_links() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("db.sqlite");
    let c = rusqlite::Connection::open(&path).unwrap();
    for sql in [
        include_str!("../migrations/001.sql"),
        include_str!("../migrations/002.sql"),
        include_str!("../migrations/003.sql"),
        include_str!("../migrations/004.sql"),
    ] {
        c.execute_batch(sql).unwrap();
    }
    c.pragma_update(None, "user_version", 4).unwrap();
    c.execute("INSERT INTO accounts(id,handle) VALUES('aziz','aziz')", [])
        .unwrap();
    c.execute(
        "INSERT INTO spaces VALUES('personal','aziz','personal',1)",
        [],
    )
    .unwrap();
    c.execute("INSERT INTO card_links(id,space_id,label,created_at,revoked) VALUES(?1,'personal','Card',1,1)",["a".repeat(32)]).unwrap();
    drop(c);
    drop(Store::open(&path).unwrap());
    let c = rusqlite::Connection::open(&path).unwrap();
    ops::validate(&c).unwrap();
    assert_eq!(
        c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        6
    );
    assert_eq!(
        c.query_row("SELECT revoked FROM card_links", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    c.execute("DROP TABLE signature_receipts", []).unwrap();
    assert!(ops::validate(&c).is_err());
}
