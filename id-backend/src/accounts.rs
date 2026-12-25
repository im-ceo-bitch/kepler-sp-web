//! Optional pilot credentials. The issuer has no authority over imported Spyder IDs.
//! Each secret has 256 random bits from the OS. Password strings are never accepted.
use crate::{
    error::{Failure, Result},
    http::{StateData, auth, cookie, decode},
    model::{Content, SpaceKind, handle},
    store::{Principal, Store, hash, now, random_token, valid_token},
};
use axum::{
    Json, Router,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::json;
use subtle::ConstantTimeEq;

const TTL: i64 = 86400;

pub(crate) fn routes() -> Router<StateData> {
    Router::new()
        .route("/v1/auth/register", post(register))
        .route("/v1/auth/login", post(login))
        .route("/v1/auth/recover", post(recover))
        .route("/v1/auth/logout", post(logout))
        .route("/v1/auth/logout-all", post(logout_all))
        .route("/v1/auth/delete", post(delete))
}

type Input<T> = std::result::Result<Json<T>, JsonRejection>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Registration {
    pub(crate) handle: String,
    pub(crate) title: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Login {
    handle: String,
    access_key: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Recovery {
    handle: String,
    recovery_key: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}

struct Keys {
    access: String,
    recovery: String,
}

fn digest(user: &str, purpose: &str, token: &str) -> String {
    hash(&format!("spyder-pilot-v1:{user}:{purpose}:{token}"))
}

fn rotate_keys(db: &Connection, user: &str) -> Result<Keys> {
    let keys = Keys {
        access: random_token(),
        recovery: random_token(),
    };
    db.execute(
        "INSERT INTO local_credentials(user_id,access_hash,recovery_hash) VALUES(?1,?2,?3)
         ON CONFLICT(user_id) DO UPDATE SET access_hash=excluded.access_hash,recovery_hash=excluded.recovery_hash",
        params![user,digest(user,"access",&keys.access),digest(user,"recovery",&keys.recovery)],
    )?;
    db.execute("DELETE FROM sessions WHERE user_id=?1", [user])?;
    Ok(keys)
}

pub(crate) fn authenticate(
    db: &Connection,
    name: &str,
    supplied: &str,
    recovery: bool,
) -> Result<String> {
    if !valid_token(supplied) || !handle(name) {
        return Err(Failure::UNAUTHORIZED);
    }
    let row: Option<(String, String, String)> = db
        .query_row(
            "SELECT a.id,l.access_hash,l.recovery_hash FROM accounts a
         JOIN local_credentials l ON l.user_id=a.id WHERE a.handle=?1 AND a.enabled=1",
            [name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (user, access_hash, recovery_hash) = row.ok_or(Failure::UNAUTHORIZED)?;
    let (purpose, expected) = if recovery {
        ("recovery", recovery_hash)
    } else {
        ("access", access_hash)
    };
    if !bool::from(
        digest(&user, purpose, supplied)
            .as_bytes()
            .ct_eq(expected.as_bytes()),
    ) {
        return Err(Failure::UNAUTHORIZED);
    }
    Ok(user)
}

fn new_account(db: &Connection, input: Registration) -> Result<String> {
    new_account_with_id(db, input, random_token())
}
pub(crate) fn new_account_with_id(
    db: &Connection,
    input: Registration,
    user: String,
) -> Result<String> {
    let title = input.title.trim();
    if !handle(&input.handle)
        || title.is_empty()
        || title.chars().count() > 120
        || title.chars().any(char::is_control)
    {
        return Err(Failure::INVALID);
    }
    let content = Content {
        title: title.into(),
        template: "Executive".into(),
        kind: Some(SpaceKind::Personal),
        ..Default::default()
    };
    if !content.valid() {
        return Err(Failure::INVALID);
    }
    let space = random_token();
    if db.execute(
        "INSERT INTO accounts(id,handle) VALUES(?1,?2) ON CONFLICT(handle) DO NOTHING",
        params![user, input.handle],
    )? == 0
    {
        return Err(Failure::CONFLICT);
    }
    db.execute(
        "INSERT INTO spaces(id,owner_id,slug,is_default) VALUES(?1,?2,'personal',1)",
        params![space, user],
    )?;
    db.execute(
        "INSERT INTO space_members VALUES(?1,?2,1,1,1)",
        params![space, user],
    )?;
    db.execute(
        "INSERT INTO drafts VALUES(?1,1,?2,'private')",
        params![space, serde_json::to_string(&content)?],
    )?;
    Ok(user)
}

enum Action {
    Register(Registration),
    Login(Login),
    Recover(Recovery),
}

async fn begin(s: StateData, h: HeaderMap, action: Action) -> Result<Response> {
    s.login_origin(&h)?;
    // A valid existing session has to be explicitly closed before switching accounts.
    let active = cookie(&s, &h)?.map(|v| hash(&v));
    let (token, keys) = s
        .store
        .run(move |c| {
            // Authentication, one-time recovery, revocation and session issuance form
            // a single transaction. Two concurrent recoveries cannot both succeed.
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if let Some(th) = active {
                let signed_in: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM sessions s JOIN accounts a ON a.id=s.user_id
                    WHERE s.token_hash=?1 AND s.expires_at>?2 AND a.enabled=1)",
                    params![th, now()],
                    |r| r.get(0),
                )?;
                if signed_in {
                    return Err(Failure::CONFLICT);
                }
            }
            let (user, replace) = match action {
                Action::Register(input) => (new_account(&tx, input)?, true),
                Action::Login(input) => (
                    authenticate(&tx, &input.handle, &input.access_key, false)?,
                    false,
                ),
                Action::Recover(input) => (
                    authenticate(&tx, &input.handle, &input.recovery_key, true)?,
                    true,
                ),
            };
            let keys = if replace {
                Some(rotate_keys(&tx, &user)?)
            } else {
                None
            };
            let count: i64 = tx.query_row(
                "SELECT count(*) FROM sessions WHERE user_id=?1 AND expires_at>?2",
                params![user, now()],
                |r| r.get(0),
            )?;
            if count >= 16 {
                return Err(Failure::LIMIT);
            }
            let token = random_token();
            tx.execute(
                "INSERT INTO sessions VALUES(?1,?2,?3,?4)",
                params![hash(&token), user, hash(&random_token()), now() + TTL],
            )?;
            tx.commit()?;
            Ok((token, keys))
        })
        .await?;
    let p = s.store.principal(token.clone()).await?;
    let mut result =
        json!({"userId":p.user_id,"handle":p.handle,"csrfToken":Store::csrf(&p,&token)});
    if let Some(keys) = keys {
        result["accessKey"] = keys.access.into();
        result["recoveryKey"] = keys.recovery.into();
    }
    Ok((
        [(header::SET_COOKIE, s.set_cookie(&token, TTL)?)],
        Json(result),
    )
        .into_response())
}

async fn register(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<Registration>,
) -> Result<Response> {
    if s.origin() == "https://id.spyder.ac" {
        return Err(Failure::FORBIDDEN);
    }
    begin(s, h, Action::Register(decode(b)?)).await
}
async fn login(State(s): State<StateData>, h: HeaderMap, b: Input<Login>) -> Result<Response> {
    begin(s, h, Action::Login(decode(b)?)).await
}
async fn recover(State(s): State<StateData>, h: HeaderMap, b: Input<Recovery>) -> Result<Response> {
    begin(s, h, Action::Recover(decode(b)?)).await
}

fn remove_account(db: &Connection, p: &Principal, confirm: Login) -> Result<()> {
    if confirm.handle != p.handle {
        return Err(Failure::FORBIDDEN);
    }
    let user = authenticate(db, &confirm.handle, &confirm.access_key, false).map_err(|e| {
        if e.0 == StatusCode::UNAUTHORIZED {
            Failure::FORBIDDEN
        } else {
            e
        }
    })?;
    if user != p.user_id {
        return Err(Failure::FORBIDDEN);
    }
    purge_account(db, &user)
}
pub(crate) fn purge_account(db: &Connection, user: &str) -> Result<()> {
    db.execute("DELETE FROM identity_flows WHERE account_id=?1", [user])?;
    db.execute("DELETE FROM identity_methods WHERE account_id=?1", [user])?;
    db.execute(
        "UPDATE identity_passkeys SET revoked=1 WHERE account_id=?1",
        [user],
    )?;
    db.execute("DELETE FROM identity_events WHERE account_id=?1", [user])?;
    // Child drafts, publications, archived markers and all grants on owned
    // spaces cascade. Remove grants received from other owners separately.
    db.execute("DELETE FROM space_members WHERE user_id=?1", [&user])?;
    db.execute("DELETE FROM signature_receipts WHERE owner_id=?1", [&user])?;
    db.execute("DELETE FROM signature_receipts WHERE signature IS NULL AND request_id IN (SELECT id FROM signature_requests WHERE sender_id=?1 OR recipient_id=?1)", [&user])?;
    db.execute(
        "DELETE FROM signature_requests WHERE sender_id=?1 OR recipient_id=?1",
        [&user],
    )?;
    db.execute("DELETE FROM spaces WHERE owner_id=?1", [&user])?;
    db.execute("DELETE FROM media WHERE owner_id=?1", [&user])?;
    db.execute("DELETE FROM local_credentials WHERE user_id=?1", [&user])?;
    // Keep a disabled tombstone so old links can never be claimed by another account.
    db.execute("UPDATE accounts SET enabled=0 WHERE id=?1", [&user])?;
    Ok(())
}

enum End {
    One,
    All,
    Delete(Login),
}
async fn end(s: StateData, h: HeaderMap, action: End) -> Result<Response> {
    let (p, token) = auth(&s, &h, true).await?;
    s.store
        .run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Store::recheck(&tx, &p)?;
            match action {
                End::One => {
                    tx.execute("DELETE FROM sessions WHERE token_hash=?1", [hash(&token)])?;
                }
                action => {
                    crate::universal::elevated_if_universal(&tx, &p)?;
                    if let End::Delete(confirm) = action {
                        remove_account(&tx, &p, confirm)?;
                    }
                    tx.execute("DELETE FROM sessions WHERE user_id=?1", [&p.user_id])?;
                }
            }
            tx.commit()?;
            Ok(())
        })
        .await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, s.set_cookie("", 0)?)],
    )
        .into_response())
}

async fn logout(State(s): State<StateData>, h: HeaderMap, b: Input<Empty>) -> Result<Response> {
    decode(b)?;
    end(s, h, End::One).await
}
async fn logout_all(State(s): State<StateData>, h: HeaderMap, b: Input<Empty>) -> Result<Response> {
    decode(b)?;
    end(s, h, End::All).await
}
async fn delete(State(s): State<StateData>, h: HeaderMap, b: Input<Login>) -> Result<Response> {
    end(s, h, End::Delete(decode(b)?)).await
}
