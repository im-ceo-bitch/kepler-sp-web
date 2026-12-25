//! Universal identity v1. The existing accounts.id is the canonical service ID.
//! Passkeys prove service access, not chain ownership. No secrets are exported.
use crate::{
    accounts::{Registration, authenticate, new_account_with_id, purge_account},
    error::{Failure, Result},
    http::{StateData, auth, cookie, decode, one_header},
    model::handle,
    store::{Principal, Store, hash, now, random_token, valid_token},
};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use ed25519_dalek::{Signature, VerifyingKey};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::{Value, json};
use subtle::ConstantTimeEq;
use webauthn_rs::prelude::*;

pub(crate) type Input<T> = std::result::Result<Json<T>, JsonRejection>;
const SESSION_TTL: i64 = 86400;
const FRESH: i64 = 300;
const FLOW_TTL: i64 = 300;
pub(crate) fn routes() -> Router<StateData> {
    Router::new()
        .route("/v1/public/identity/capabilities", get(capabilities))
        .route("/v1/public/identity/name/{name}", get(name))
        .route("/v1/identity/profile", get(profile))
        .route("/v1/identity/security", get(security))
        .route("/v1/identity/passkey/register/start", post(register_start))
        .route(
            "/v1/identity/passkey/register/finish",
            post(register_finish),
        )
        .route("/v1/identity/passkey/auth/start", post(auth_start))
        .route("/v1/identity/passkey/auth/finish", post(auth_finish))
        .route("/v1/identity/passkeys/{id}", delete(revoke_passkey))
        .route("/v1/identity/sessions/{id}", delete(revoke_session))
        .route("/v1/identity/session/refresh", post(refresh))
        .route("/v1/identity/methods/{provider}", delete(unlink))
        .route("/v1/identity/account/delete", post(delete_account))
        .route("/v1/identity/pair/start", post(pair_start))
        .route("/v1/identity/pair/approve", post(pair_approve))
        .route("/v1/identity/pair/claim", post(pair_claim))
        .route("/v1/identity/key/start", post(key_start))
        .route("/v1/identity/key/finish", post(key_finish))
}
pub(crate) fn passkeys(s: &StateData) -> Result<Webauthn> {
    let origin = Url::parse(s.origin()).map_err(|_| Failure::INVALID)?;
    let rp = origin.host_str().ok_or(Failure::INVALID)?;
    WebauthnBuilder::new(rp, &origin)
        .and_then(|b| b.rp_name("Spyder ID").build())
        .map_err(|_| Failure::INTERNAL)
}
pub(crate) fn channel(s: &StateData, h: &HeaderMap) -> Result<&'static str> {
    if h.contains_key("origin") {
        if one_header(h, "origin") != Some(s.origin()) {
            return Err(Failure::FORBIDDEN);
        }
        Ok("web")
    } else if s.native_enabled()
        && one_header(h, "x-spyder-client") == Some("ios")
        && !h.contains_key("cookie")
    {
        Ok("native")
    } else {
        Err(Failure::FORBIDDEN)
    }
}
pub(crate) async fn anonymous(s: &StateData, h: &HeaderMap) -> Result<&'static str> {
    let ch = channel(s, h)?;
    if ch == "web" {
        s.login_origin(h)?;
        if let Some(t) = cookie(s, h)?
            && s.store.principal(t).await.is_ok()
        {
            return Err(Failure::CONFLICT);
        }
    } else {
        s.login_budget()?;
        if h.contains_key("authorization") {
            return Err(Failure::CONFLICT);
        }
    }
    Ok(ch)
}
pub(crate) fn event(c: &Connection, user: &str, kind: &str) -> Result<()> {
    c.execute(
        "INSERT INTO identity_events VALUES(?1,?2,?3,?4)",
        params![random_token()[..32].to_owned(), user, kind, now()],
    )?;
    c.execute("DELETE FROM identity_events WHERE account_id=?1 AND id NOT IN (SELECT id FROM identity_events WHERE account_id=?1 ORDER BY created_at DESC,id DESC LIMIT 100)",[user])?;
    Ok(())
}
pub(crate) fn identity(c: &Connection, user: &str) -> Result<String> {
    if let Some(uuid) = c
        .query_row(
            "SELECT webauthn_handle FROM universal_identities WHERE account_id=?1",
            [user],
            |r| r.get(0),
        )
        .optional()?
    {
        return Ok(uuid);
    }
    let uuid = Uuid::new_v4().to_string();
    c.execute(
        "INSERT INTO universal_identities(account_id,webauthn_handle,created_at) VALUES(?1,?2,?3)",
        params![user, uuid, now()],
    )?;
    Ok(uuid)
}
pub(crate) fn elevated(c: &Connection, p: &Principal) -> Result<()> {
    Store::recheck(c, p)?;
    let ok:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM identity_sessions s JOIN identity_passkeys k ON k.id=s.credential_id AND k.account_id=?2 AND k.revoked=0 WHERE s.token_hash=?1 AND s.method='passkey' AND s.authenticated_at>?3)",params![p.token_hash,p.user_id,now()-FRESH],|r|r.get(0))?;
    if ok {
        Ok(())
    } else {
        Err(Failure(StatusCode::FORBIDDEN, "step_up_required"))
    }
}
pub(crate) fn elevated_if_universal(c: &Connection, p: &Principal) -> Result<()> {
    let enabled: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM universal_identities WHERE account_id=?1)",
        [&p.user_id],
        |r| r.get(0),
    )?;
    if enabled {
        elevated(c, p)
    } else {
        Store::recheck(c, p)
    }
}
pub(crate) fn grant_first(c: &Connection, p: &Principal, legacy: Option<&str>) -> Result<()> {
    Store::recheck(c, p)?;
    let count: i64 = c.query_row(
        "SELECT count(*) FROM identity_passkeys WHERE account_id=?1",
        [&p.user_id],
        |r| r.get(0),
    )?;
    if count > 0 {
        return elevated(c, p);
    }
    let local: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM local_credentials WHERE user_id=?1)",
        [&p.user_id],
        |r| r.get(0),
    )?;
    if local {
        let u = authenticate(c, &p.handle, legacy.ok_or(Failure::FORBIDDEN)?, false)?;
        if u != p.user_id {
            return Err(Failure::FORBIDDEN);
        }
        return Ok(());
    }
    // A first key is allowed only for a freshly provider-verified provisional account
    // without an Ed25519 binding or previous passkeys. It is not chain ownership.
    let ok:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM identity_sessions s JOIN universal_identities i ON i.account_id=?2 WHERE s.token_hash=?1 AND s.method IN('email','google','apple') AND s.authenticated_at>?3 AND i.ed25519_key IS NULL)",params![p.token_hash,p.user_id,now()-FRESH],|r|r.get(0))?;
    if ok { Ok(()) } else { Err(Failure::FORBIDDEN) }
}
#[allow(clippy::too_many_arguments)] // Explicit session issuance fields are intentionally not ambient state.
pub(crate) fn issue_tx(
    c: &Connection,
    user: &str,
    method: &str,
    ch: &str,
    credential: Option<&str>,
    retire: Option<&str>,
    time: i64,
    expiry: i64,
) -> Result<String> {
    if let Some(old) = retire {
        c.execute(
            "DELETE FROM sessions WHERE token_hash=?1 AND user_id=?2",
            params![old, user],
        )?;
    }
    let active: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM accounts WHERE id=?1 AND enabled=1)",
        [user],
        |r| r.get(0),
    )?;
    if !active {
        return Err(Failure::UNAUTHORIZED);
    }
    let count: i64 = c.query_row(
        "SELECT count(*) FROM sessions WHERE user_id=?1 AND expires_at>?2",
        params![user, now()],
        |r| r.get(0),
    )?;
    if count >= 16 {
        return Err(Failure::LIMIT);
    }
    let token = random_token();
    let th = hash(&token);
    c.execute(
        "INSERT INTO sessions VALUES(?1,?2,?3,?4)",
        params![th, user, hash(&random_token()), expiry],
    )?;
    c.execute(
        "INSERT INTO identity_sessions VALUES(?1,?2,?3,?4,?5,?6)",
        params![
            th,
            random_token()[..32].to_owned(),
            method,
            ch,
            time,
            credential
        ],
    )?;
    Ok(token)
}
pub(crate) fn issue(
    c: &Connection,
    user: &str,
    method: &str,
    ch: &str,
    credential: Option<&str>,
    retire: Option<&str>,
) -> Result<String> {
    issue_tx(
        c,
        user,
        method,
        ch,
        credential,
        retire,
        now(),
        now() + SESSION_TTL,
    )
}
pub(crate) async fn session_response(s: &StateData, token: String, ch: &str) -> Result<Response> {
    let p = s.store.principal(token.clone()).await?;
    let mut data = json!({"userId":p.user_id,"handle":p.handle,"csrfToken":Store::csrf(&p,&token)});
    if ch == "native" {
        data["accessToken"] = token.into();
        Ok(Json(data).into_response())
    } else {
        // Refresh never extends absolute expiry; cookie lifetime cannot exceed DB expiry.
        let th = hash(&token);
        let ttl = s
            .store
            .run(move |c| {
                Ok(c.query_row(
                    "SELECT expires_at FROM sessions WHERE token_hash=?1",
                    [th],
                    |r| r.get::<_, i64>(0),
                )? - now())
            })
            .await?
            .clamp(0, SESSION_TTL);
        Ok((
            [(header::SET_COOKIE, s.set_cookie(&token, ttl)?)],
            Json(data),
        )
            .into_response())
    }
}
#[derive(Clone)]
pub(crate) struct Flow {
    pub account: Option<String>,
    pub session: Option<String>,
    pub data: Value,
}
pub(crate) fn save_flow(
    c: &Connection,
    kind: &str,
    account: Option<&str>,
    session: Option<&str>,
    ch: &str,
    data: &Value,
    ttl: i64,
) -> Result<String> {
    c.execute("DELETE FROM identity_flows WHERE expires_at<=?1", [now()])?;
    let n: i64 = c.query_row("SELECT count(*) FROM identity_flows", [], |r| r.get(0))?;
    if n >= 512 {
        return Err(Failure::LIMIT);
    }
    if let Some(user) = account {
        let n: i64 = c.query_row(
            "SELECT count(*) FROM identity_flows WHERE account_id=?1",
            [user],
            |r| r.get(0),
        )?;
        if n >= 16 {
            return Err(Failure::LIMIT);
        }
    }
    let id = random_token();
    c.execute("INSERT INTO identity_flows(id,kind,account_id,session_hash,channel,data,expires_at) VALUES(?1,?2,?3,?4,?5,?6,?7)",params![id,kind,account,session,ch,serde_json::to_string(data)?,now()+ttl])?;
    Ok(id)
}
pub(crate) fn find_flow(c: &Connection, id: &str, kind: &str, ch: &str) -> Result<Flow> {
    if !valid_token(id) {
        return Err(Failure::INVALID);
    }
    let row:(Option<String>,Option<String>,String,String,i64)=c.query_row("SELECT account_id,session_hash,channel,data,expires_at FROM identity_flows WHERE id=?1 AND kind=?2 AND channel=?3 AND expires_at>?4",params![id,kind,ch,now()],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional()?.ok_or(Failure::UNAVAILABLE)?;
    Ok(Flow {
        account: row.0,
        session: row.1,
        data: serde_json::from_str(&row.3)?,
    })
}
pub(crate) fn bind_flow(f: &Flow, p: Option<&Principal>) -> Result<()> {
    match (f.session.as_deref(), p) {
        (None, None) => Ok(()),
        (Some(s), Some(p)) if s == p.token_hash && f.account.as_deref() == Some(&p.user_id) => {
            Ok(())
        }
        _ => Err(Failure::FORBIDDEN),
    }
}
pub(crate) async fn take(
    s: &StateData,
    id: String,
    kind: &'static str,
    ch: &str,
    p: Option<&Principal>,
) -> Result<Flow> {
    let ch = ch.to_owned();
    let p = p.cloned();
    s.store
        .run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let f = find_flow(&tx, &id, kind, &ch)?;
            bind_flow(&f, p.as_ref())?;
            if let Some(p) = &p {
                Store::recheck(&tx, p)?;
            }
            tx.execute("DELETE FROM identity_flows WHERE id=?1", [id])?;
            tx.commit()?;
            Ok(f)
        })
        .await
}
pub(crate) fn text(v: &Value, k: &str) -> Result<String> {
    v[k].as_str().map(str::to_owned).ok_or(Failure::INTERNAL)
}
fn key_id(id: &CredentialID) -> String {
    hash(
        &id.as_ref()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>(),
    )
}
fn list_keys(c: &Connection, user: &str) -> Result<Vec<(String, String, Passkey)>> {
    let mut q =
        c.prepare("SELECT id,credential FROM identity_passkeys WHERE account_id=?1 AND revoked=0")?;
    let rows = q
        .query_map([user], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    rows.into_iter()
        .map(|(id, raw)| Ok((id, raw.clone(), serde_json::from_str(&raw)?)))
        .collect()
}
fn valid_title(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.trim().chars().count() <= max && !s.chars().any(char::is_control)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RegisterStart {
    purpose: String,
    handle: Option<String>,
    title: Option<String>,
    label: String,
    legacy_key: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RegisterFinish {
    flow_id: String,
    credential: RegisterPublicKeyCredential,
    purpose: String,
}
async fn register_start(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<RegisterStart>,
) -> Result<Json<Value>> {
    let b = decode(b)?;
    if !valid_title(&b.label, 80) {
        return Err(Failure::INVALID);
    }
    let (ch, p) = match b.purpose.as_str() {
        "create" => (anonymous(&s, &h).await?, None),
        "attach" => (channel(&s, &h)?, Some(auth(&s, &h, true).await?.0)),
        _ => return Err(Failure::INVALID),
    };
    let wa = passkeys(&s)?;
    let result=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let (user,name,title,uuid,exclude,legacy)=if let Some(p)=&p{
            grant_first(&tx,p,b.legacy_key.as_deref())?;
            let uuid=tx.query_row("SELECT webauthn_handle FROM universal_identities WHERE account_id=?1",[&p.user_id],|r|r.get::<_,String>(0)).optional()?.unwrap_or_else(||Uuid::new_v4().to_string());
            let keys=list_keys(&tx,&p.user_id)?;
            if keys.len()>=8{return Err(Failure::LIMIT);}
            let prior:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM identity_passkeys WHERE account_id=?1)",[&p.user_id],|r|r.get(0))?;
            (p.user_id.clone(),p.handle.clone(),p.handle.clone(),uuid,Some(keys.into_iter().map(|(_,_,k)|k.cred_id().clone()).collect()),!prior)
        }else{
            let name=b.handle.ok_or(Failure::INVALID)?;let title=b.title.ok_or(Failure::INVALID)?;
            if !handle(&name)||!valid_title(&title,120){return Err(Failure::INVALID);}
            if tx.query_row("SELECT EXISTS(SELECT 1 FROM accounts WHERE handle=?1)",[&name],|r|r.get::<_,bool>(0))?{return Err(Failure::CONFLICT);}
            (random_token(),name,title.trim().to_owned(),Uuid::new_v4().to_string(),None,false)
        };
        let (options,state)=wa.start_passkey_registration(Uuid::parse_str(&uuid).map_err(|_|Failure::INTERNAL)?,&name,&title,exclude).map_err(|_|Failure::INVALID)?;
        let d=json!({"user":user,"name":name,"title":title,"uuid":uuid,"label":b.label.trim(),"state":state,"first":legacy});
        let flow=save_flow(&tx,"passkey-register",p.as_ref().map(|p|p.user_id.as_str()),p.as_ref().map(|p|p.token_hash.as_str()),ch,&d,FLOW_TTL)?;
        tx.commit()?;Ok(json!({"flowId":flow,"options":options,"expiresIn":FLOW_TTL}))
    }).await?;
    Ok(Json(result))
}
async fn register_finish(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<RegisterFinish>,
) -> Result<Response> {
    let b = decode(b)?;
    let (ch, p) = match b.purpose.as_str() {
        "create" => (anonymous(&s, &h).await?, None),
        "attach" => (channel(&s, &h)?, Some(auth(&s, &h, true).await?.0)),
        _ => return Err(Failure::INVALID),
    };
    let f = take(&s, b.flow_id, "passkey-register", ch, p.as_ref()).await?;
    let state: PasskeyRegistration = serde_json::from_value(f.data["state"].clone())?;
    let key = passkeys(&s)?
        .finish_passkey_registration(&b.credential, &state)
        .map_err(|_| Failure::UNAUTHORIZED)?;
    let cid = key_id(key.cred_id());
    let token=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let user=text(&f.data,"user")?;
        if tx.query_row("SELECT EXISTS(SELECT 1 FROM identity_passkeys WHERE id=?1)",[&cid],|r|r.get::<_,bool>(0))?{return Err(Failure::CONFLICT);}
        if let Some(p)=&p{
            Store::recheck(&tx,p)?;
            let n:i64=tx.query_row("SELECT count(*) FROM identity_passkeys WHERE account_id=?1",[&user],|r|r.get(0))?;
            // The first enrollment was explicitly authorized at start, bound to the same
            // still live session; a concurrent first enrollment invalidates this flow.
            if f.data["first"]==true {if n!=0{return Err(Failure::CONFLICT);}}
            else{elevated(&tx,p)?;}
            if n>=16{return Err(Failure::LIMIT);}
            tx.execute("INSERT INTO universal_identities(account_id,webauthn_handle,created_at) VALUES(?1,?2,?3) ON CONFLICT(account_id) DO NOTHING",params![user,text(&f.data,"uuid")?,now()])?;
            let uuid:String=tx.query_row("SELECT webauthn_handle FROM universal_identities WHERE account_id=?1",[&user],|r|r.get(0))?;
            if uuid!=text(&f.data,"uuid")?{return Err(Failure::CONFLICT);}
        }else{
            new_account_with_id(&tx,Registration{handle:text(&f.data,"name")?,title:text(&f.data,"title")?},user.clone())?;
            tx.execute("INSERT INTO universal_identities(account_id,webauthn_handle,created_at) VALUES(?1,?2,?3)",params![user,text(&f.data,"uuid")?,now()])?;
        }
        tx.execute("INSERT INTO identity_passkeys(id,account_id,credential,label,created_at) VALUES(?1,?2,?3,?4,?5)",params![cid,user,serde_json::to_string(&key)?,text(&f.data,"label")?,now()])?;
        event(&tx,&user,"passkey_added")?;
        let token=issue(&tx,&user,"passkey",ch,Some(&cid),p.as_ref().map(|p|p.token_hash.as_str()))?;
        tx.commit()?;Ok(token)
    }).await?;
    session_response(&s, token, ch).await
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AuthStart {
    handle: Option<String>,
    step_up: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AuthFinish {
    flow_id: String,
    credential: PublicKeyCredential,
    step_up: bool,
}
async fn auth_start(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<AuthStart>,
) -> Result<Json<Value>> {
    let b = decode(b)?;
    let (ch, p) = if b.step_up {
        (channel(&s, &h)?, Some(auth(&s, &h, true).await?.0))
    } else {
        (anonymous(&s, &h).await?, None)
    };
    let wa = passkeys(&s)?;
    Ok(Json(
        s.store
            .run(move |c| {
                let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
                let user = if let Some(p) = &p {
                    Store::recheck(&tx, p)?;
                    p.user_id.clone()
                } else {
                    let name = b.handle.ok_or(Failure::INVALID)?;
                    tx.query_row(
                        "SELECT id FROM accounts WHERE handle=?1 AND enabled=1",
                        [name],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()?
                    .ok_or(Failure::UNAUTHORIZED)?
                };
                let keys = list_keys(&tx, &user)?;
                if keys.is_empty() {
                    return Err(Failure::UNAUTHORIZED);
                }
                let (options, state) = wa
                    .start_passkey_authentication(
                        &keys.iter().map(|k| k.2.clone()).collect::<Vec<_>>(),
                    )
                    .map_err(|_| Failure::UNAUTHORIZED)?;
                let versions = keys
                    .iter()
                    .map(|k| (k.0.clone(), hash(&k.1)))
                    .collect::<std::collections::BTreeMap<_, _>>();
                let id = save_flow(
                    &tx,
                    "passkey-auth",
                    Some(&user),
                    p.as_ref().map(|p| p.token_hash.as_str()),
                    ch,
                    &json!({"state":state,"versions":versions}),
                    FLOW_TTL,
                )?;
                tx.commit()?;
                Ok(json!({"flowId":id,"options":options,"expiresIn":FLOW_TTL}))
            })
            .await?,
    ))
}
async fn auth_finish(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<AuthFinish>,
) -> Result<Response> {
    let b = decode(b)?;
    let (ch, p) = if b.step_up {
        (channel(&s, &h)?, Some(auth(&s, &h, true).await?.0))
    } else {
        (anonymous(&s, &h).await?, None)
    };
    let f = take(&s, b.flow_id, "passkey-auth", ch, p.as_ref()).await?;
    let state: PasskeyAuthentication = serde_json::from_value(f.data["state"].clone())?;
    let result = passkeys(&s)?
        .finish_passkey_authentication(&b.credential, &state)
        .map_err(|_| Failure::UNAUTHORIZED)?;
    if !result.user_verified() {
        return Err(Failure::UNAUTHORIZED);
    }
    let cid = key_id(result.cred_id());
    let token=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(p)=&p{Store::recheck(&tx,p)?;}
        let user=f.account.ok_or(Failure::INTERNAL)?;
        let raw:String=tx.query_row("SELECT credential FROM identity_passkeys WHERE id=?1 AND account_id=?2 AND revoked=0",params![cid,user],|r|r.get(0)).optional()?.ok_or(Failure::UNAUTHORIZED)?;
        if f.data["versions"][&cid]!=hash(&raw){return Err(Failure::CONFLICT);}
        let mut k:Passkey=serde_json::from_str(&raw)?;
        if k.update_credential(&result).is_none(){return Err(Failure::UNAUTHORIZED);}
        tx.execute("UPDATE identity_passkeys SET credential=?1,last_used=?2 WHERE id=?3",params![serde_json::to_string(&k)?,now(),cid])?;
        event(&tx,&user,if p.is_some(){"passkey_step_up"}else{"passkey_login"})?;
        let token=issue(&tx,&user,"passkey",ch,Some(&cid),p.as_ref().map(|p|p.token_hash.as_str()))?;
        tx.commit()?;Ok(token)
    }).await?;
    session_response(&s, token, ch).await
}
async fn capabilities(State(s): State<StateData>) -> Json<Value> {
    Json(
        json!({"protocol":"spyder-universal-identity-v1","rpId":Url::parse(s.origin()).ok().and_then(|u|u.host_str().map(str::to_owned)),"origin":s.origin(),"passkey":passkeys(&s).is_ok(),"native":s.native_enabled(),"google":crate::providers::available(&s,"google"),"apple":crate::providers::available(&s,"apple"),"email":crate::providers::available(&s,"email"),"chain":"not_connected","legacyMigration":true}),
    )
}
async fn name(State(s): State<StateData>, Path(name): Path<String>) -> Result<Json<Value>> {
    if !handle(&name) {
        return Err(Failure::INVALID);
    }
    let available = s
        .store
        .run(move |c| {
            Ok(!c.query_row(
                "SELECT EXISTS(SELECT 1 FROM accounts WHERE handle=?1)",
                [name],
                |r| r.get::<_, bool>(0),
            )?)
        })
        .await?;
    Ok(Json(
        json!({"availableLocally":available,"chainConfirmed":false}),
    ))
}
fn profile_value(c: &Connection, p: &Principal) -> Result<Value> {
    Store::recheck(c, p)?;
    let has_key: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM identity_passkeys WHERE account_id=?1 AND revoked=0)",
        [&p.user_id],
        |r| r.get(0),
    )?;
    let bound: Option<String> = c
        .query_row(
            "SELECT ed25519_key FROM universal_identities WHERE account_id=?1",
            [&p.user_id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?
        .flatten();
    let space: Option<String> = c
        .query_row(
            "SELECT id FROM spaces WHERE owner_id=?1 AND is_default=1",
            [&p.user_id],
            |r| r.get(0),
        )
        .optional()?;
    let legacy: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM local_credentials WHERE user_id=?1)",
        [&p.user_id],
        |r| r.get(0),
    )?;
    let trust = elevated(c, p).is_ok();
    Ok(
        json!({"accountId":p.user_id,"handle":p.handle,"passkey":has_key,"legacyCredentials":legacy,"ed25519PublicKey":bound,"identityOwnership":if bound.is_some(){"key_possession_proven"}else{"unbound"},"chainStatus":"not_connected","chainNameConfirmed":false,"localNameReserved":true,"personalSpaceId":space,"trustedConnection":has_key,"messaging":"not_connected","freshPasskey":trust,"genesisComplete":false}),
    )
}
async fn profile(State(s): State<StateData>, h: HeaderMap) -> Result<Json<Value>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(s.store.run(move |c| profile_value(c, &p)).await?))
}
async fn security(State(s): State<StateData>, h: HeaderMap) -> Result<Json<Value>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(s.store.run(move|c|{
        let profile=profile_value(c,&p)?;
        let mut q=c.prepare("SELECT id,label,created_at,last_used,revoked FROM identity_passkeys WHERE account_id=?1 ORDER BY created_at DESC LIMIT 16")?;
        let keys=q.query_map([&p.user_id],|r|Ok(json!({"id":r.get::<_,String>(0)?,"label":r.get::<_,String>(1)?,"createdAt":r.get::<_,i64>(2)?,"lastUsed":r.get::<_,Option<i64>>(3)?,"revoked":r.get::<_,bool>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut q=c.prepare("SELECT i.id,i.method,i.authenticated_at,s.expires_at,s.token_hash,i.channel FROM sessions s LEFT JOIN identity_sessions i ON i.token_hash=s.token_hash WHERE s.user_id=?1 AND s.expires_at>?2 ORDER BY s.expires_at DESC")?;
        let sessions=q.query_map(params![p.user_id,now()],|r|Ok(json!({"id":r.get::<_,Option<String>>(0)?,"method":r.get::<_,Option<String>>(1)?.unwrap_or("legacy".into()),"authenticatedAt":r.get::<_,Option<i64>>(2)?,"expiresAt":r.get::<_,i64>(3)?,"current":r.get::<_,String>(4)?==p.token_hash,"channel":r.get::<_,Option<String>>(5)?.unwrap_or("web".into())})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut q=c.prepare("SELECT provider,created_at,last_used FROM identity_methods WHERE account_id=?1 ORDER BY created_at")?;
        let methods=q.query_map([&p.user_id],|r|Ok(json!({"provider":r.get::<_,String>(0)?,"createdAt":r.get::<_,i64>(1)?,"lastUsed":r.get::<_,Option<i64>>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut q=c.prepare("SELECT event,created_at FROM identity_events WHERE account_id=?1 ORDER BY created_at DESC,id DESC LIMIT 30")?;
        let events=q.query_map([&p.user_id],|r|Ok(json!({"event":r.get::<_,String>(0)?,"createdAt":r.get::<_,i64>(1)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(json!({"profile":profile,"passkeys":keys,"sessions":sessions,"methods":methods,"events":events}))
    }).await?))
}
async fn revoke_passkey(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;elevated(&tx,&p)?;
        let n:i64=tx.query_row("SELECT count(*) FROM identity_passkeys WHERE account_id=?1 AND revoked=0",[&p.user_id],|r|r.get(0))?;
        if n<2{return Err(Failure::CONFLICT);}
        if tx.execute("UPDATE identity_passkeys SET revoked=1 WHERE id=?1 AND account_id=?2 AND revoked=0",params![id,p.user_id])?!=1{return Err(Failure::UNAVAILABLE);}
        tx.execute("DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM identity_sessions WHERE credential_id=?1)",[&id])?;
        event(&tx,&p.user_id,"passkey_revoked")?;tx.commit()?;Ok(())
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn revoke_session(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;elevated(&tx,&p)?;
        if tx.execute("DELETE FROM sessions WHERE user_id=?1 AND token_hash IN (SELECT token_hash FROM identity_sessions WHERE id=?2)",params![p.user_id,id])?!=1{return Err(Failure::UNAVAILABLE);}
        event(&tx,&p.user_id,"session_revoked")?;tx.commit()?;Ok(())
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Empty {}
async fn refresh(State(s): State<StateData>, h: HeaderMap, b: Input<Empty>) -> Result<Response> {
    decode(b)?;
    let (p, _) = auth(&s, &h, true).await?;
    let ch = channel(&s, &h)?;
    let token=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;Store::recheck(&tx,&p)?;
        let (method,time,credential,expiry):(String,i64,Option<String>,i64)=tx.query_row("SELECT coalesce(i.method,'legacy'),coalesce(i.authenticated_at,0),i.credential_id,s.expires_at FROM sessions s LEFT JOIN identity_sessions i ON i.token_hash=s.token_hash WHERE s.token_hash=?1",[&p.token_hash],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
        let token=issue_tx(&tx,&p.user_id,&method,ch,credential.as_deref(),Some(&p.token_hash),time,expiry)?;
        tx.commit()?;Ok(token)
    }).await?;
    session_response(&s, token, ch).await
}
async fn unlink(
    State(s): State<StateData>,
    Path(provider): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;elevated(&tx,&p)?;
        if tx.execute("DELETE FROM identity_methods WHERE account_id=?1 AND provider=?2",params![p.user_id,provider])?==0{return Err(Failure::UNAVAILABLE);}
        tx.execute("DELETE FROM sessions WHERE user_id=?1 AND token_hash IN (SELECT token_hash FROM identity_sessions WHERE method=?2)",params![p.user_id,provider])?;
        event(&tx,&p.user_id,"method_unlinked")?;tx.commit()?;Ok(())
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeleteAccount {
    handle: String,
}
async fn delete_account(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<DeleteAccount>,
) -> Result<Response> {
    let (p, _) = auth(&s, &h, true).await?;
    let b = decode(b)?;
    if b.handle != p.handle {
        return Err(Failure::FORBIDDEN);
    }
    s.store
        .run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            elevated(&tx, &p)?;
            purge_account(&tx, &p.user_id)?;
            tx.execute("DELETE FROM sessions WHERE user_id=?1", [&p.user_id])?;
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
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PairStart {
    handle: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PairApprove {
    flow_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PairClaim {
    flow_id: String,
    secret: String,
}
async fn pair_start(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<PairStart>,
) -> Result<Json<Value>> {
    let ch = anonymous(&s, &h).await?;
    let b = decode(b)?;
    if !handle(&b.handle) {
        return Err(Failure::INVALID);
    }
    let secret = random_token();
    let digest = hash(&secret);
    let flow = s
        .store
        .run(move |c| {
            save_flow(
                c,
                "pair",
                None,
                None,
                ch,
                &json!({"handle":b.handle,"secretHash":digest,"approved":false}),
                FLOW_TTL,
            )
        })
        .await?;
    Ok(Json(
        json!({"flowId":flow,"secret":secret,"expiresIn":FLOW_TTL}),
    ))
}
async fn pair_approve(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<PairApprove>,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    let b = decode(b)?;
    if !valid_token(&b.flow_id) {
        return Err(Failure::INVALID);
    }
    s.store
        .run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            elevated(&tx, &p)?;
            let ch: String = tx
                .query_row(
                    "SELECT channel FROM identity_flows WHERE id=?1 AND kind='pair'",
                    [&b.flow_id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or(Failure::UNAVAILABLE)?;
            let mut f = find_flow(&tx, &b.flow_id, "pair", &ch)?;
            if f.data["handle"] != p.handle || f.data["approved"] == true {
                return Err(Failure::FORBIDDEN);
            }
            f.data["approved"] = true.into();
            tx.execute(
                "UPDATE identity_flows SET account_id=?1,data=?2,session_hash=?3 WHERE id=?4",
                params![
                    p.user_id,
                    serde_json::to_string(&f.data)?,
                    p.token_hash,
                    b.flow_id
                ],
            )?;
            event(&tx, &p.user_id, "device_login_approved")?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn pair_claim(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<PairClaim>,
) -> Result<Response> {
    let ch = anonymous(&s, &h).await?;
    let b = decode(b)?;
    if !valid_token(&b.secret) {
        return Err(Failure::INVALID);
    }
    let token = s
        .store
        .run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let f = find_flow(&tx, &b.flow_id, "pair", ch)?;
            if !bool::from(
                hash(&b.secret)
                    .as_bytes()
                    .ct_eq(text(&f.data, "secretHash")?.as_bytes()),
            ) {
                return Err(Failure::UNAUTHORIZED);
            }
            if f.data["approved"] != true {
                return Err(Failure(StatusCode::CONFLICT, "approval_pending"));
            }
            let user = f.account.ok_or(Failure::INTERNAL)?;
            let source = f.session.ok_or(Failure::FORBIDDEN)?;
            let live:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash=?1 AND user_id=?2 AND expires_at>?3)",params![source,user,now()],|r|r.get(0))?;
            if !live{return Err(Failure::FORBIDDEN);}
            tx.execute("DELETE FROM identity_flows WHERE id=?1", [b.flow_id])?;
            let token = issue(&tx, &user, "device_approval", ch, None, None)?;
            event(&tx, &user, "device_login")?;
            tx.commit()?;
            Ok(token)
        })
        .await?;
    session_response(&s, token, ch).await
}
fn unhex<const N: usize>(v: &str) -> Result<[u8; N]> {
    if v.len() != N * 2
        || !v
            .bytes()
            .all(|x| x.is_ascii_digit() || (b'a'..=b'f').contains(&x))
    {
        return Err(Failure::INVALID);
    }
    let mut out = [0; N];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&v[i * 2..i * 2 + 2], 16).map_err(|_| Failure::INVALID)?;
    }
    Ok(out)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KeyStart {
    public_key: String,
    purpose: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct KeyFinish {
    flow_id: String,
    signature: String,
    purpose: String,
}
async fn key_start(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<KeyStart>,
) -> Result<Json<Value>> {
    let b = decode(b)?;
    VerifyingKey::from_bytes(&unhex::<32>(&b.public_key)?).map_err(|_| Failure::INVALID)?;
    let (ch, p) = match b.purpose.as_str() {
        "link" => (channel(&s, &h)?, Some(auth(&s, &h, true).await?.0)),
        "login" => (anonymous(&s, &h).await?, None),
        _ => return Err(Failure::INVALID),
    };
    let origin = s.origin().to_owned();
    Ok(Json(s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let user=if let Some(p)=&p{elevated(&tx,p)?;p.user_id.clone()}else{
            tx.query_row("SELECT i.account_id FROM universal_identities i JOIN accounts a ON a.id=i.account_id WHERE i.ed25519_key=?1 AND a.enabled=1",[&b.public_key],|r|r.get::<_,String>(0)).optional()?.ok_or(Failure::UNAUTHORIZED)?
        };
        let message=serde_json::to_string(&json!(["spyder-id-ed25519-possession-v1",b.purpose,user,b.public_key,origin,random_token(),now()+FLOW_TTL]))?;
        let id=save_flow(&tx,"ed25519",Some(&user),p.as_ref().map(|p|p.token_hash.as_str()),ch,&json!({"message":message,"key":b.public_key,"purpose":b.purpose}),FLOW_TTL)?;
        tx.commit()?;Ok(json!({"flowId":id,"message":message,"expiresIn":FLOW_TTL,"chainStatus":"not_connected"}))
    }).await?))
}
async fn key_finish(
    State(s): State<StateData>,
    h: HeaderMap,
    b: Input<KeyFinish>,
) -> Result<Response> {
    let b = decode(b)?;
    let (ch, p) = match b.purpose.as_str() {
        "link" => (channel(&s, &h)?, Some(auth(&s, &h, true).await?.0)),
        "login" => (anonymous(&s, &h).await?, None),
        _ => return Err(Failure::INVALID),
    };
    let f = take(&s, b.flow_id, "ed25519", ch, p.as_ref()).await?;
    if f.data["purpose"] != b.purpose {
        return Err(Failure::INVALID);
    }
    let public = text(&f.data, "key")?;
    let key = VerifyingKey::from_bytes(&unhex::<32>(&public)?).map_err(|_| Failure::INVALID)?;
    key.verify_strict(
        text(&f.data, "message")?.as_bytes(),
        &Signature::from_bytes(&unhex::<64>(&b.signature)?),
    )
    .map_err(|_| Failure::UNAUTHORIZED)?;
    let token=s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;let user=f.account.ok_or(Failure::INTERNAL)?;
        if let Some(p)=&p{
            elevated(&tx,p)?;
            let current:Option<String>=tx.query_row("SELECT ed25519_key FROM universal_identities WHERE account_id=?1",[&user],|r|r.get(0))?;
            if current.as_deref().is_some_and(|x|x!=public){return Err(Failure::CONFLICT);}
            let other:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM universal_identities WHERE ed25519_key=?1 AND account_id<>?2)",params![public,user],|r|r.get(0))?;
            if other{return Err(Failure::CONFLICT);}
            tx.execute("UPDATE universal_identities SET ed25519_key=?1,key_bound_at=coalesce(key_bound_at,?2) WHERE account_id=?3",params![public,now(),user])?;
            event(&tx,&user,"ed25519_possession_linked")?;tx.commit()?;Ok(None)
        }else{
            let bound:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM universal_identities WHERE account_id=?1 AND ed25519_key=?2)",params![user,public],|r|r.get(0))?;
            if !bound{return Err(Failure::UNAUTHORIZED);}
            let token=issue(&tx,&user,"ed25519",ch,None,None)?;
            event(&tx,&user,"ed25519_login")?;tx.commit()?;Ok(Some(token))
        }
    }).await?;
    if let Some(token) = token {
        session_response(&s, token, ch).await
    } else {
        Ok(
            Json(
                json!({"identityOwnership":"key_possession_proven","chainStatus":"not_connected"}),
            )
            .into_response(),
        )
    }
}
