use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use serde_json::{Value, json};
use spyder_id_runtime::{
    http::{StateData, router},
    model::Content,
    store::Store,
};
use tempfile::TempDir;
use tower::ServiceExt;

const HOST: &str = "127.0.0.1:4195";
const ORIGIN: &str = "http://127.0.0.1:4195";
struct User {
    cookie: String,
    csrf: String,
}
struct Pilot {
    _temp: TempDir,
    store: Store,
    app: Router,
    owner: User,
    guest: User,
}
async fn setup() -> Pilot {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("desk.sqlite")).unwrap();
    async fn add(store: &Store, user: &str) -> User {
        store
            .provision(
                user.into(),
                user.into(),
                user.into(),
                "personal".into(),
                user.into(),
            )
            .await
            .unwrap();
        let token = store.issue(user.into(), 3600).await.unwrap();
        let principal = store.principal(token.clone()).await.unwrap();
        User {
            cookie: format!("__Host-spyder_session={token}"),
            csrf: Store::csrf(&principal, &token),
        }
    }
    let owner = add(&store, "aziz").await;
    let guest = add(&store, "umar").await;
    let app = router(StateData::new(store.clone(), HOST.into(), ORIGIN.into()));
    Pilot {
        _temp: dir,
        store,
        app,
        owner,
        guest,
    }
}
impl Pilot {
    async fn send(
        &self,
        user: Option<&User>,
        method: &str,
        path: &str,
        body: Value,
        expected: u16,
    ) -> Value {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", HOST);
        if let Some(u) = user {
            req = req
                .header("cookie", &u.cookie)
                .header("origin", ORIGIN)
                .header("x-csrf-token", &u.csrf);
        }
        if method == "PUT" && path.ends_with("/draft") {
            req = req.header("if-match", "\"v1\"");
        }
        let data = if body.is_null() {
            Body::empty()
        } else {
            req = req.header("content-type", "application/json");
            Body::from(body.to_string())
        };
        let res = self
            .app
            .clone()
            .oneshot(req.body(data).unwrap())
            .await
            .unwrap();
        assert_eq!(res.status(), expected, "{method} {path} {body}");
        assert_eq!(res.headers()["cache-control"], "no-store");
        let bytes = to_bytes(res.into_body(), 100_000).await.unwrap();
        if expected == 204 {
            assert!(bytes.is_empty());
            return Value::Null;
        }
        serde_json::from_slice(&bytes).unwrap()
    }
    async fn get(&self, user: Option<&User>, path: &str, status: u16) -> Value {
        self.send(user, "GET", path, Value::Null, status).await
    }
    async fn create(&self, slug: &str, status: u16) -> Value {
        self.send(
            Some(&self.owner),
            "POST",
            "/v1/spaces",
            json!({"slug":slug,"content":content()}),
            status,
        )
        .await
    }
    async fn save(&self, user: &User, id: &str, visibility: &str, status: u16) -> Value {
        self.send(
            Some(user),
            "PUT",
            &format!("/v1/spaces/{id}/draft"),
            json!({"content":content(),"visibility":visibility}),
            status,
        )
        .await
    }
    async fn action(
        &self,
        user: &User,
        id: &str,
        action: &str,
        version: i64,
        status: u16,
    ) -> Value {
        self.send(
            Some(user),
            "POST",
            &format!("/v1/spaces/{id}/{action}"),
            json!({"expectedVersion":version}),
            status,
        )
        .await
    }
    async fn grant(&self, user: &User, id: &str, edit: bool, publish: bool, status: u16) -> Value {
        self.send(
            Some(user),
            "PUT",
            &format!("/v1/spaces/{id}/members/umar"),
            json!({"edit":edit,"publish":publish}),
            status,
        )
        .await
    }
}
fn content() -> Value {
    json!({"title":"Umar Auto","kind":"business","template":"Corporate","bio":"Auto","role":"Consultant","phone":"+998901234567","email":"office+cars@example.com","design":{"accent":"violet","profileTheme":"system","corners":"rounded","surface":"glass","cover":"soft"}})
}

#[test]
fn profile_fields_are_typed_and_safe_for_links() {
    let validate = |v: Value| serde_json::from_value::<Content>(v).is_ok_and(|c| c.valid());
    assert!(validate(content()));
    assert!(validate(json!({"title":"Old","template":"Pure"})));
    for (key, invalid) in [
        ("kind", json!("superuser")),
        ("role", json!("   ")),
        ("role", json!("x\ny")),
        ("role", json!("x".repeat(81))),
        ("email", json!("name@host")),
        ("email", json!("bad..alias@example.com")),
        ("email", json!("@example.com")),
        ("email", json!("user@example.com?bcc=foo@bad.example")),
        ("email", json!("u@bad-.com")),
        ("email", json!("é@example.com")),
        ("phone", json!("+123456")),
        ("phone", json!("+1234567890123456")),
        ("phone", json!("+01234567")),
        ("phone", json!("+1234567;ext=2")),
        ("role", Value::Null),
        ("design", Value::Null),
        ("design", json!({})),
        ("tokens", json!(true)),
    ] {
        let mut v = content();
        v[key] = invalid;
        assert!(!validate(v.clone()), "{v}");
    }
    for key in [
        "profileTheme",
        "corners",
        "accent",
        "surface",
        "cover",
        "image",
    ] {
        let mut v = content();
        v["design"][key] = json!("invalid");
        assert!(!validate(v));
    }
}

#[tokio::test]
async fn create_is_private_and_directory_is_a_public_snapshot() {
    let p = setup().await;
    p.get(None, "/v1/public/aziz/spaces", 404).await;
    p.send(
        None,
        "POST",
        "/v1/spaces",
        json!({"slug":"cars","content":content()}),
        401,
    )
    .await;
    for slug in ["api", "a/b", "An", "xn--test", "-dash", ""] {
        p.create(slug, 422).await;
    }
    let created = p.create("cars", 201).await;
    let id = created["spaceId"].as_str().unwrap();
    assert_eq!(
        created,
        json!({
            "spaceId":id,"slug":"cars","handle":"aziz","isDefault":false,
            "owner":true,"archived":false,"permissions":["readDraft","edit","publish"],
            "version":1,"content":content(),"title":"Umar Auto","publication":null,"visibility":"private"
        })
    );
    assert_eq!(p.get(Some(&p.owner), "/v1/spaces", 200).await[1], created);
    p.create("cars", 409).await;
    p.get(None, "/v1/public/aziz?space=cars", 404).await;
    p.save(&p.owner, id, "public", 200).await;
    p.get(None, "/v1/public/aziz/spaces", 404).await;
    p.action(&p.owner, id, "publish", 2, 200).await;
    let other = p.create("unlisted", 201).await;
    let alt = other["spaceId"].as_str().unwrap();
    p.save(&p.owner, alt, "unlisted", 200).await;
    p.action(&p.owner, alt, "publish", 2, 200).await;
    p.get(None, "/v1/public/aziz?space=unlisted", 200).await;
    let public = p.get(None, "/v1/public/aziz?space=cars", 200).await;
    assert_eq!(
        public,
        json!({"handle":"aziz","space":"cars","content":content()})
    );
    p.save(&p.owner, "aziz", "public", 200).await;
    p.action(&p.owner, "aziz", "publish", 2, 200).await;
    p.store
        .run(|c| {
            c.execute(
                "UPDATE drafts SET content=json_set(content,'$.title','PRIVATE') WHERE version=2",
                [],
            )?;
            Ok(())
        })
        .await
        .unwrap();
    let links = p.get(None, "/v1/public/aziz/spaces", 200).await;
    assert_eq!(
        links,
        json!([{"slug":"personal","title":"Umar Auto","isDefault":true},{"slug":"cars","title":"Umar Auto","isDefault":false}])
    );
}

#[tokio::test]
async fn permissions_enforced_and_revocation_is_immediate() {
    let p = setup().await;
    let member = "/v1/spaces/aziz/members/umar";
    let owner = Some(&p.owner);
    let guest = Some(&p.guest);
    p.get(guest, "/v1/spaces/aziz/members", 404).await;
    p.send(
        owner,
        "DELETE",
        "/v1/spaces/aziz/members/aziz",
        Value::Null,
        422,
    )
    .await;
    p.send(
        owner,
        "PUT",
        member,
        json!({"edit":true,"publish":true,"owner":true}),
        422,
    )
    .await;
    let grant = p.grant(&p.owner, "aziz", true, false, 200).await;
    assert_eq!(
        grant,
        json!({"handle":"umar","permissions":["readDraft","edit"]})
    );
    assert_eq!(
        p.get(owner, "/v1/spaces/aziz/members", 200).await,
        json!([grant])
    );
    let spaces = p.get(guest, "/v1/spaces", 200).await;
    assert_eq!(spaces[1]["owner"], false);
    assert_eq!(spaces[1]["handle"], "aziz");
    assert!(spaces[1].get("archived").is_none());
    p.get(guest, "/v1/spaces/aziz/members", 403).await;
    p.grant(&p.guest, "aziz", true, true, 403).await;
    p.send(guest, "DELETE", member, Value::Null, 403).await;
    p.save(&p.guest, "aziz", "public", 403).await;
    p.save(&p.guest, "aziz", "private", 200).await;
    p.action(&p.guest, "aziz", "publish", 2, 403).await;
    p.action(&p.guest, "aziz", "unpublish", 2, 403).await;
    p.grant(&p.owner, "aziz", false, true, 200).await;
    p.save(&p.guest, "aziz", "public", 403).await;
    p.action(&p.guest, "aziz", "publish", 2, 200).await;
    p.send(owner, "DELETE", member, Value::Null, 204).await;
    p.get(guest, "/v1/spaces/aziz/draft", 404).await;
    p.action(&p.guest, "aziz", "publish", 2, 404).await;
    assert_eq!(
        p.get(owner, "/v1/spaces/aziz/members", 200).await,
        json!([])
    );
}

#[tokio::test]
async fn archive_and_unpublish_fence_stale_versions() {
    let p = setup().await;
    let created = p.create("sales", 201).await;
    let id = created["spaceId"].as_str().unwrap();
    let link = "/v1/public/aziz?space=sales";
    p.save(&p.owner, id, "public", 200).await;
    p.grant(&p.owner, id, true, true, 200).await;
    p.action(&p.guest, id, "publish", 2, 200).await;
    p.action(&p.owner, id, "unpublish", 1, 409).await;
    p.get(None, link, 200).await;
    p.action(&p.guest, id, "unpublish", 2, 204).await;
    p.get(None, link, 404).await;
    p.action(&p.owner, id, "publish", 2, 409).await;
    p.action(&p.owner, id, "publish", 3, 200).await;
    p.action(&p.owner, "aziz", "archive", 1, 409).await;
    p.action(&p.guest, id, "archive", 3, 404).await;
    p.action(&p.owner, id, "archive", 2, 409).await;
    p.action(&p.owner, id, "archive", 3, 204).await;
    p.get(None, link, 404).await;
    p.get(None, "/v1/public/aziz/spaces", 404).await;
    p.get(Some(&p.guest), &format!("/v1/spaces/{id}/draft"), 404)
        .await;
    p.action(&p.owner, id, "publish", 4, 404).await;
    p.save(&p.owner, id, "private", 404).await;
    p.grant(&p.owner, id, false, false, 404).await;
    assert_eq!(
        p.get(Some(&p.guest), "/v1/spaces", 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let all = p.get(Some(&p.owner), "/v1/spaces", 200).await;
    assert_eq!(all[1]["archived"], true);
    assert_eq!(all[1]["content"], content());
    assert_eq!(all[1]["publication"], Value::Null);
    assert_eq!(all[1]["visibility"], "private");
    assert_eq!(all[1]["version"], 4);
    p.action(&p.owner, id, "restore", 3, 409).await;
    p.action(&p.owner, id, "restore", 4, 204).await;
    p.action(&p.owner, id, "restore", 5, 409).await;
    p.get(None, link, 404).await;
    let draft = p
        .get(Some(&p.guest), &format!("/v1/spaces/{id}/draft"), 200)
        .await;
    assert_eq!(draft["version"], 5);
    assert_eq!(draft["draft"]["visibility"], "private");
}

#[tokio::test]
async fn disabled_owner_also_blocks_members_and_directory() {
    let p = setup().await;
    p.save(&p.owner, "aziz", "public", 200).await;
    p.action(&p.owner, "aziz", "publish", 2, 200).await;
    p.grant(&p.owner, "aziz", true, true, 200).await;
    p.store
        .run(|c| {
            c.execute("UPDATE accounts SET enabled=0 WHERE handle='aziz'", [])?;
            Ok(())
        })
        .await
        .unwrap();
    p.get(None, "/v1/public/aziz", 404).await;
    p.get(None, "/v1/public/aziz/spaces", 404).await;
    p.get(Some(&p.guest), "/v1/spaces/aziz/draft", 404).await;
    p.action(&p.guest, "aziz", "publish", 2, 404).await;
    assert_eq!(
        p.get(Some(&p.guest), "/v1/spaces", 200)
            .await
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn duplicate_slug_is_atomic_and_names_are_scoped_by_owner() {
    let p = setup().await;
    let owner = Some(&p.owner);
    let body = json!({"slug":"dealer","content":content()});
    let request = || {
        let req = Request::builder()
            .header("host", HOST)
            .header("cookie", &p.owner.cookie)
            .header("origin", ORIGIN)
            .header("x-csrf-token", &p.owner.csrf)
            .header("content-type", "application/json")
            .method("POST")
            .uri("/v1/spaces")
            .body(Body::from(body.to_string()))
            .unwrap();
        p.app.clone().oneshot(req)
    };
    let (one, two) = tokio::join!(request(), request());
    let mut statuses = [
        one.unwrap().status().as_u16(),
        two.unwrap().status().as_u16(),
    ];
    statuses.sort();
    assert_eq!(statuses, [201, 409]);
    let list = p.get(owner, "/v1/spaces", 200).await;
    assert_eq!(list.as_array().unwrap().len(), 2);
    let other = p
        .send(Some(&p.guest), "POST", "/v1/spaces", body, 201)
        .await;
    assert_ne!(list[1]["spaceId"], other["spaceId"]);
    assert_eq!(other["handle"], "umar");
}

#[tokio::test]
async fn invalid_csrf_never_changes_memberships_or_publication() {
    let p = setup().await;
    let forged = User {
        cookie: p.owner.cookie.clone(),
        csrf: p.guest.csrf.clone(),
    };
    p.grant(&forged, "aziz", true, true, 403).await;
    p.get(Some(&p.guest), "/v1/spaces/aziz/draft", 404).await;
    p.save(&p.owner, "aziz", "public", 200).await;
    p.action(&p.owner, "aziz", "publish", 2, 200).await;
    p.action(&forged, "aziz", "unpublish", 2, 403).await;
    p.get(None, "/v1/public/aziz", 200).await;
}
