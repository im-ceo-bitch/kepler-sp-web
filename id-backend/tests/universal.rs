use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, StatusCode},
};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Value, json};
use spyder_id_runtime::{
    http::{StateData, router},
    store::Store,
};
use tower::ServiceExt;
use webauthn_authenticator_rs::{WebauthnAuthenticator, softpasskey::SoftPasskey};
use webauthn_rs::prelude::{CreationChallengeResponse, RequestChallengeResponse, Url};
const WEB: &str = "https://id.spyder.ac";
const HOST: &str = "127.0.0.1:4180";
struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    data: Value,
}
impl Reply {
    fn ok(&self) {
        assert!(self.status.is_success(), "{} {}", self.status, self.data);
    }
    fn cookie(&self) -> &str {
        self.headers["set-cookie"]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
    }
    fn csrf(&self) -> &str {
        self.data["csrfToken"].as_str().unwrap()
    }
}
fn app(origin: &str) -> Router {
    let db = Store::open(std::path::Path::new(":memory:")).unwrap();
    router(
        StateData::new(db, HOST.into(), format!("http://{HOST}"))
            .with_web_accounts(origin.into())
            .unwrap(),
    )
}
async fn req(
    app: &Router,
    origin: &str,
    method: &str,
    path: &str,
    session: Option<&Reply>,
    data: Value,
) -> Reply {
    let mut b = Request::builder()
        .method(method)
        .uri(format!("/v1{path}"))
        .header("host", HOST)
        .header("origin", origin);
    if let Some(r) = session {
        b = b
            .header("cookie", r.cookie())
            .header("x-csrf-token", r.csrf());
    }
    let body = if method == "POST" {
        b = b.header("content-type", "application/json");
        Body::from(data.to_string())
    } else {
        Body::empty()
    };
    let (head, body) = app
        .clone()
        .oneshot(b.body(body).unwrap())
        .await
        .unwrap()
        .into_parts();
    let bytes = to_bytes(body, 200_000).await.unwrap();
    Reply {
        status: head.status,
        headers: head.headers,
        data: if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        },
    }
}
async fn register(
    app: &Router,
    wa: &mut WebauthnAuthenticator<SoftPasskey>,
    origin: &str,
    purpose: &str,
    session: Option<&Reply>,
    body: Value,
) -> (Reply, Value) {
    let start = req(
        app,
        origin,
        "POST",
        "/identity/passkey/register/start",
        session,
        body,
    )
    .await;
    start.ok();
    let options: CreationChallengeResponse =
        serde_json::from_value(start.data["options"].clone()).unwrap();
    let cred = wa
        .do_registration(Url::parse(origin).unwrap(), options)
        .unwrap();
    let finish = json!({"flowId":start.data["flowId"],"purpose":purpose,"credential":cred});
    let result = req(
        app,
        origin,
        "POST",
        "/identity/passkey/register/finish",
        session,
        finish.clone(),
    )
    .await;
    (result, finish)
}
async fn login(
    app: &Router,
    wa: &mut WebauthnAuthenticator<SoftPasskey>,
    origin: &str,
    session: Option<&Reply>,
    handle: &str,
) -> (Reply, Value) {
    let start = req(
        app,
        origin,
        "POST",
        "/identity/passkey/auth/start",
        session,
        json!({"stepUp":session.is_some(),"handle":handle}),
    )
    .await;
    start.ok();
    let options: RequestChallengeResponse =
        serde_json::from_value(start.data["options"].clone()).unwrap();
    let cred = wa
        .do_authentication(Url::parse(origin).unwrap(), options)
        .unwrap();
    let finish =
        json!({"flowId":start.data["flowId"],"stepUp":session.is_some(),"credential":cred});
    let result = req(
        app,
        origin,
        "POST",
        "/identity/passkey/auth/finish",
        session,
        finish.clone(),
    )
    .await;
    (result, finish)
}
fn hex(v: &[u8]) -> String {
    v.iter().map(|x| format!("{x:02x}")).collect()
}
#[tokio::test]
async fn actual_webauthn_identity_rotation_pairing_and_ed25519() {
    let a = app(WEB);
    let mut wa = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let (r, replay) = register(
        &a,
        &mut wa,
        WEB,
        "create",
        None,
        json!({"purpose":"create","handle":"aziz","title":"Aziz","label":"Test passkey"}),
    )
    .await;
    r.ok();
    assert!(
        r.headers["set-cookie"]
            .to_str()
            .unwrap()
            .contains("Secure; HttpOnly; SameSite=Strict")
    );
    let id = r.data["userId"].clone();
    assert!(
        !req(
            &a,
            WEB,
            "POST",
            "/identity/passkey/register/finish",
            None,
            replay
        )
        .await
        .status
        .is_success()
    );
    let p = req(&a, WEB, "GET", "/identity/profile", Some(&r), Value::Null).await;
    p.ok();
    assert_eq!(p.data["accountId"], id);
    assert_eq!(p.data["passkey"], true);
    assert_eq!(p.data["chainNameConfirmed"], false);
    assert_eq!(p.data["chainStatus"], "not_connected");
    assert_eq!(p.data["genesisComplete"], false);
    let space = p.data["personalSpaceId"].clone();
    let rotated = req(
        &a,
        WEB,
        "POST",
        "/identity/session/refresh",
        Some(&r),
        json!({}),
    )
    .await;
    rotated.ok();
    assert_eq!(rotated.data["userId"], id);
    assert_eq!(
        req(&a, WEB, "GET", "/session", Some(&r), Value::Null)
            .await
            .status,
        401
    );
    let pair = req(
        &a,
        WEB,
        "POST",
        "/identity/pair/start",
        None,
        json!({"handle":"aziz"}),
    )
    .await;
    pair.ok();
    let claim = json!({"flowId":pair.data["flowId"],"secret":pair.data["secret"]});
    assert!(
        !req(&a, WEB, "POST", "/identity/pair/claim", None, claim.clone())
            .await
            .status
            .is_success()
    );
    req(
        &a,
        WEB,
        "POST",
        "/identity/pair/approve",
        Some(&rotated),
        json!({"flowId":pair.data["flowId"]}),
    )
    .await
    .ok();
    let paired = req(&a, WEB, "POST", "/identity/pair/claim", None, claim.clone()).await;
    paired.ok();
    assert_eq!(paired.data["userId"], id);
    assert!(
        !req(&a, WEB, "POST", "/identity/pair/claim", None, claim)
            .await
            .status
            .is_success()
    );
    assert_eq!(
        req(
            &a,
            WEB,
            "POST",
            "/identity/account/delete",
            Some(&paired),
            json!({"handle":"aziz"})
        )
        .await
        .status,
        403
    );
    let (elevated, f) = login(&a, &mut wa, WEB, Some(&paired), "aziz").await;
    elevated.ok();
    assert_eq!(elevated.data["userId"], id);
    assert!(
        !req(
            &a,
            WEB,
            "POST",
            "/identity/passkey/auth/finish",
            Some(&elevated),
            f
        )
        .await
        .status
        .is_success()
    );
    let key = SigningKey::from_bytes(&[9; 32]);
    let public = hex(key.verifying_key().as_bytes());
    let k = req(
        &a,
        WEB,
        "POST",
        "/identity/key/start",
        Some(&elevated),
        json!({"purpose":"link","publicKey":public}),
    )
    .await;
    k.ok();
    let signature = hex(&key
        .sign(k.data["message"].as_str().unwrap().as_bytes())
        .to_bytes());
    req(
        &a,
        WEB,
        "POST",
        "/identity/key/finish",
        Some(&elevated),
        json!({"purpose":"link","flowId":k.data["flowId"],"signature":signature}),
    )
    .await
    .ok();
    let p = req(
        &a,
        WEB,
        "GET",
        "/identity/profile",
        Some(&elevated),
        Value::Null,
    )
    .await;
    p.ok();
    assert_eq!(p.data["identityOwnership"], "key_possession_proven");
    assert_eq!(p.data["chainStatus"], "not_connected");
    assert_eq!(p.data["personalSpaceId"], space);
    let (again, _) = login(&a, &mut wa, WEB, None, "aziz").await;
    again.ok();
    assert_eq!(again.data["userId"], id);
    assert_eq!(
        req(
            &a,
            "https://attacker.example",
            "POST",
            "/identity/passkey/auth/start",
            None,
            json!({"stepUp":false,"handle":"aziz"})
        )
        .await
        .status,
        403
    );
}
#[tokio::test]
async fn legacy_enrollment_preserves_account_and_space() {
    let origin = "https://id.example.org";
    let a = app(origin);
    let mut wa = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let old = req(
        &a,
        origin,
        "POST",
        "/auth/register",
        None,
        json!({"handle":"legacy","title":"Legacy"}),
    )
    .await;
    old.ok();
    let id = old.data["userId"].clone();
    let profile = req(
        &a,
        origin,
        "GET",
        "/identity/profile",
        Some(&old),
        Value::Null,
    )
    .await;
    profile.ok();
    assert_eq!(profile.data["legacyCredentials"], true);
    let bad = req(
        &a,
        origin,
        "POST",
        "/identity/passkey/register/start",
        Some(&old),
        json!({"purpose":"attach","label":"Legacy passkey","legacyKey":"0".repeat(64)}),
    )
    .await;
    assert!(!bad.status.is_success());
    let (new, _) = register(
        &a,
        &mut wa,
        origin,
        "attach",
        Some(&old),
        json!({"purpose":"attach","label":"Legacy passkey","legacyKey":old.data["accessKey"]}),
    )
    .await;
    new.ok();
    assert_eq!(new.data["userId"], id);
    let updated = req(
        &a,
        origin,
        "GET",
        "/identity/profile",
        Some(&new),
        Value::Null,
    )
    .await;
    updated.ok();
    assert_eq!(
        updated.data["personalSpaceId"],
        profile.data["personalSpaceId"]
    );
    assert_eq!(updated.data["chainNameConfirmed"], false);
    assert_eq!(updated.data["passkey"], true);
}

async fn native_req(
    app: &Router,
    method: &str,
    path: &str,
    session: Option<&Reply>,
    data: Value,
) -> Reply {
    let mut b = Request::builder()
        .method(method)
        .uri(format!("/v1{path}"))
        .header("host", HOST)
        .header("x-spyder-client", "ios");
    if let Some(s) = session {
        b = b
            .header(
                "authorization",
                format!("Bearer {}", s.data["accessToken"].as_str().unwrap()),
            )
            .header("x-csrf-token", s.csrf());
    }
    let body = if method == "POST" {
        b = b.header("content-type", "application/json");
        Body::from(data.to_string())
    } else {
        Body::empty()
    };
    let (head, body) = app
        .clone()
        .oneshot(b.body(body).unwrap())
        .await
        .unwrap()
        .into_parts();
    let bytes = to_bytes(body, 200_000).await.unwrap();
    Reply {
        status: head.status,
        headers: head.headers,
        data: if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        },
    }
}
#[tokio::test]
async fn native_api_is_opt_in_and_preserves_same_web_identity() {
    let a = app(WEB);
    let mut wa = WebauthnAuthenticator::new(SoftPasskey::new(true));
    let start = native_req(
        &a,
        "POST",
        "/identity/passkey/register/start",
        None,
        json!({"purpose":"create","handle":"native","title":"Native","label":"iOS test"}),
    )
    .await;
    if std::env::var("SPYDER_NATIVE_ENABLED").as_deref() != Ok("1") {
        assert_eq!(start.status, 403);
        return;
    }
    start.ok();
    let options: CreationChallengeResponse =
        serde_json::from_value(start.data["options"].clone()).unwrap();
    let cred = wa
        .do_registration(Url::parse(WEB).unwrap(), options)
        .unwrap();
    let native = native_req(
        &a,
        "POST",
        "/identity/passkey/register/finish",
        None,
        json!({"purpose":"create","flowId":start.data["flowId"],"credential":cred}),
    )
    .await;
    native.ok();
    assert!(native.data["accessToken"].is_string());
    assert!(!native.headers.contains_key("set-cookie"));
    let profile = native_req(&a, "GET", "/identity/profile", Some(&native), Value::Null).await;
    profile.ok();
    assert_eq!(profile.data["accountId"], native.data["userId"]);
    let (web, _) = login(&a, &mut wa, WEB, None, "native").await;
    web.ok();
    assert_eq!(web.data["userId"], native.data["userId"]);
    assert!(web.data["accessToken"].is_null());
    let web_profile = req(&a, WEB, "GET", "/identity/profile", Some(&web), Value::Null).await;
    web_profile.ok();
    assert_eq!(
        web_profile.data["personalSpaceId"],
        profile.data["personalSpaceId"]
    );
    let bad = Request::builder()
        .uri("/v1/session")
        .header("host", HOST)
        .header(
            "cookie",
            format!(
                "__Host-spyder_session={}",
                native.data["accessToken"].as_str().unwrap()
            ),
        )
        .body(Body::empty())
        .unwrap();
    assert_eq!(a.clone().oneshot(bad).await.unwrap().status(), 401);
    let rotate = native_req(
        &a,
        "POST",
        "/identity/session/refresh",
        Some(&native),
        json!({}),
    )
    .await;
    rotate.ok();
    assert_eq!(rotate.data["userId"], native.data["userId"]);
    assert_eq!(
        native_req(&a, "GET", "/session", Some(&native), Value::Null)
            .await
            .status,
        401
    );
}
