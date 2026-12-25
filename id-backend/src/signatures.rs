//! Detached signatures: WebCrypto P-256 keys, Rust verification, local account attribution.
//! No claim of qualified signature, legal identity or blockchain finality.
use crate::{
    error::{Failure, Result},
    http::{StateData, auth, decode},
    model::{Content, SpaceKind, handle, id},
    store::{Store, now, random_token, valid_token},
};
use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use p256::ecdsa::{Signature, VerifyingKey, signature::Verifier};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const MAX_BYTES: i64 = 52_428_800;
const PROTOCOL: &str = "spyder-signature-v1";
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn unhex(s: &str, n: usize) -> Result<Vec<u8>> {
    if s.len() != n * 2
        || !s
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    {
        return Err(Failure::INVALID);
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|_| Failure::INVALID))
        .collect()
}
fn opaque(s: &str) -> bool {
    s.len() == 32 && unhex(s, 16).is_ok()
}
fn digest_input(hash: &str, bytes: i64, label: &str) -> Result<String> {
    let label = label.trim();
    if !valid_token(hash)
        || !(1..=MAX_BYTES).contains(&bytes)
        || label.is_empty()
        || label.chars().count() > 120
        || label.chars().any(char::is_control)
    {
        return Err(Failure::INVALID);
    }
    Ok(label.to_owned())
}
fn key(s: &str) -> Result<VerifyingKey> {
    let raw = unhex(s, 65)?;
    if raw[0] != 4 {
        return Err(Failure::INVALID);
    }
    VerifyingKey::from_sec1_bytes(&raw).map_err(|_| Failure::INVALID)
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Proof {
    protocol: String,
    receipt_id: String,
    handle: String,
    scope: String,
    business: Option<String>,
    space: Option<String>,
    digest: String,
    bytes: i64,
    created_at: i64,
    public_key: String,
}
impl Proof {
    fn canonical(&self) -> Result<Vec<u8>> {
        Ok(serde_json::to_vec(&serde_json::json!([
            self.protocol,
            self.receipt_id,
            self.handle,
            self.scope,
            self.business,
            self.space,
            self.digest,
            self.bytes,
            self.created_at,
            self.public_key
        ]))?)
    }
    fn check(&self, signature: &str) -> Result<()> {
        let sig = Signature::from_slice(&unhex(signature, 64)?).map_err(|_| Failure::INVALID)?;
        key(&self.public_key)?
            .verify(&self.canonical()?, &sig)
            .map_err(|_| Failure::INVALID)
    }
    fn commitment(&self, signature: &str) -> Result<String> {
        let mut h = Sha256::new();
        h.update(b"spyder-signature-anchor-v1\0");
        h.update(self.canonical()?);
        h.update(unhex(signature, 64)?);
        Ok(hex(&h.finalize()))
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Prepare {
    label: String,
    digest: String,
    bytes: i64,
    space_id: Option<String>,
    request_id: Option<String>,
    public_key: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Complete {
    signature: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    proof: Proof,
    signature: String,
    revoked_at: Option<i64>,
    commitment: String,
    identity: &'static str,
    anchor: &'static str,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrivateReceipt {
    label: String,
    #[serde(flatten)]
    receipt: Receipt,
}
fn receipt(proof: Proof, signature: String, revoked_at: Option<i64>) -> Result<Receipt> {
    // Recheck even after database restore/corruption; no green state on invalid proof.
    proof.check(&signature).map_err(|_| Failure::INTERNAL)?;
    let commitment = proof.commitment(&signature)?;
    Ok(Receipt {
        proof,
        signature,
        revoked_at,
        commitment,
        identity: "local-account",
        anchor: "not-anchored",
    })
}
fn business(c: &Connection, user: &str, space: &str) -> Result<(String, String)> {
    if !id(space) {
        return Err(Failure::UNAVAILABLE);
    }
    let (slug,content):(String,String)=c.query_row("SELECT s.slug,p.content FROM spaces s JOIN publications p ON p.space_id=s.id
      WHERE s.id=?1 AND s.owner_id=?2 AND p.visibility IN('public','unlisted') AND NOT EXISTS(SELECT 1 FROM archived_spaces WHERE space_id=s.id)",params![space,user],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.ok_or(Failure::UNAVAILABLE)?;
    let value: Content = serde_json::from_str(&content)?;
    if value.kind != Some(SpaceKind::Business) {
        return Err(Failure::UNAVAILABLE);
    }
    Ok((slug, value.title))
}
fn pending_request(
    c: &Connection,
    request: &str,
    user: &str,
    digest: &str,
    bytes: i64,
) -> Result<()> {
    let ok:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM signature_requests r JOIN accounts a ON a.id=r.sender_id WHERE r.id=?1 AND r.recipient_id=?2 AND r.digest=?3 AND r.bytes=?4 AND r.state='pending' AND r.expires_at>?5 AND a.enabled=1)",params![request,user,digest,bytes,now()],|r|r.get(0))?;
    if !ok {
        return Err(Failure::UNAVAILABLE);
    }
    Ok(())
}
pub(crate) async fn prepare(
    State(s): State<StateData>,
    h: HeaderMap,
    body: std::result::Result<Json<Prepare>, JsonRejection>,
) -> Result<(StatusCode, Json<Proof>)> {
    let (p, _) = auth(&s, &h, true).await?;
    let input = decode(body)?;
    let label = digest_input(&input.digest, input.bytes, &input.label)?;
    key(&input.public_key)?;
    if input.request_id.as_ref().is_some_and(|v| !opaque(v)) {
        return Err(Failure::INVALID);
    }
    let proof=s.store.run(move |c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        crate::universal::elevated_if_universal(&tx,&p)?;
        tx.execute("DELETE FROM signature_receipts WHERE owner_id=?1 AND signature IS NULL AND expires_at<=?2",params![p.user_id,now()])?;
        let (total,pending):(i64,i64)=tx.query_row("SELECT count(*),coalesce(sum(signature IS NULL),0) FROM signature_receipts WHERE owner_id=?1",[&p.user_id],|r|Ok((r.get(0)?,r.get(1)?)))?;
        if total>=128||pending>=8{return Err(Failure::LIMIT);}
        if let Some(req)=&input.request_id{pending_request(&tx,req,&p.user_id,&input.digest,input.bytes)?;}
        let (space,title)=match &input.space_id{Some(space)=>{let (slug,title)=business(&tx,&p.user_id,space)?;(Some(slug),Some(title))},None=>(None,None)};
        let proof=Proof{protocol:PROTOCOL.into(),receipt_id:random_token()[..32].into(),handle:p.handle,scope:if space.is_some(){"business"}else{"personal"}.into(),business:title,space,digest:input.digest,bytes:input.bytes,created_at:now(),public_key:input.public_key};
        tx.execute("INSERT INTO signature_receipts(id,owner_id,space_id,request_id,label,proof,created_at,expires_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![proof.receipt_id,p.user_id,input.space_id,input.request_id,label,serde_json::to_string(&proof)?,proof.created_at,proof.created_at+600])?;
        tx.commit()?; Ok(proof)
    }).await?;
    Ok((StatusCode::CREATED, Json(proof)))
}
pub(crate) async fn complete(
    State(s): State<StateData>,
    Path(rid): Path<String>,
    h: HeaderMap,
    body: std::result::Result<Json<Complete>, JsonRejection>,
) -> Result<Json<Receipt>> {
    let (p, _) = auth(&s, &h, true).await?;
    if !opaque(&rid) {
        return Err(Failure::UNAVAILABLE);
    }
    let input = decode(body)?;
    unhex(&input.signature, 64)?;
    Ok(Json(s.store.run(move |c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        crate::universal::elevated_if_universal(&tx,&p)?;
        let (raw,space,request,prior,revoked,expiry):(String,Option<String>,Option<String>,Option<String>,Option<i64>,i64)=tx.query_row("SELECT proof,space_id,request_id,signature,revoked_at,expires_at FROM signature_receipts WHERE id=?1 AND owner_id=?2",params![rid,p.user_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?,r.get(5)?))).optional()?.ok_or(Failure::UNAVAILABLE)?;
        let proof:Proof=serde_json::from_str(&raw)?;
        if proof.receipt_id!=rid||proof.handle!=p.handle{return Err(Failure::INTERNAL);}
        if let Some(previous)=prior {
            if previous!=input.signature||revoked.is_some(){return Err(Failure::CONFLICT);}
            return receipt(proof,previous,revoked);
        }
        if expiry<=now()||revoked.is_some(){return Err(Failure::CONFLICT);}
        proof.check(&input.signature)?;
        if let Some(space)=space {
            let (slug,title)=business(&tx,&p.user_id,&space)?;
            if proof.business.as_deref()!=Some(&title)||proof.space.as_deref()!=Some(&slug){return Err(Failure::CONFLICT);}
        }
        if let Some(req)=request {
            pending_request(&tx,&req,&p.user_id,&proof.digest,proof.bytes)?;
            tx.execute("UPDATE signature_requests SET state='completed',receipt_id=?1 WHERE id=?2",params![rid,req])?;
        }
        tx.execute("UPDATE signature_receipts SET signature=?1 WHERE id=?2",params![input.signature,rid])?;
        // Cryptographic verification happens before the transaction is committed.
        let result=receipt(proof,input.signature,None)?;
        tx.commit()?;Ok(result)
    }).await?))
}
pub(crate) async fn list(
    State(s): State<StateData>,
    h: HeaderMap,
) -> Result<Json<Vec<PrivateReceipt>>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(s.store.run(move |c|{
        let tx=c.transaction()?;Store::recheck(&tx,&p)?;
        let mut q=tx.prepare("SELECT label,proof,signature,revoked_at FROM signature_receipts WHERE owner_id=?1 AND signature IS NOT NULL ORDER BY created_at DESC,id")?;
        let mut rows=q.query([p.user_id])?;let mut out=vec![];
        while let Some(r)=rows.next()?{out.push(PrivateReceipt{label:r.get(0)?,receipt:receipt(serde_json::from_str(&r.get::<_,String>(1)?)?,r.get(2)?,r.get(3)?)?});}
        Ok(out)
    }).await?))
}
pub(crate) async fn revoke(
    State(s): State<StateData>,
    Path(rid): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    if !opaque(&rid) {
        return Err(Failure::UNAVAILABLE);
    }
    s.store.run(move |c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;crate::universal::elevated_if_universal(&tx,&p)?;
        if tx.execute("UPDATE signature_receipts SET revoked_at=coalesce(revoked_at,?1) WHERE id=?2 AND owner_id=?3 AND signature IS NOT NULL",params![now(),rid,p.user_id])?!=1{return Err(Failure::UNAVAILABLE);}
        tx.commit()?;Ok(())
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn public(
    State(s): State<StateData>,
    Path(rid): Path<String>,
) -> Result<Json<Receipt>> {
    if !opaque(&rid) {
        return Err(Failure::UNAVAILABLE);
    }
    Ok(Json(s.store.run(move|c|{
        let(raw,sig,rev):(String,String,Option<i64>)=c.query_row("SELECT r.proof,r.signature,r.revoked_at FROM signature_receipts r JOIN accounts a ON a.id=r.owner_id WHERE r.id=?1 AND r.signature IS NOT NULL AND a.enabled=1",[&rid],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?.ok_or(Failure::UNAVAILABLE)?;
        let proof:Proof=serde_json::from_str(&raw)?;
        if proof.receipt_id!=rid{return Err(Failure::INTERNAL);}
        receipt(proof,sig,rev)
    }).await?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RequestInput {
    recipient: String,
    label: String,
    digest: String,
    bytes: i64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SigningRequest {
    id: String,
    sender: String,
    recipient: String,
    label: String,
    digest: String,
    bytes: i64,
    created_at: i64,
    expires_at: i64,
    state: String,
    receipt_id: Option<String>,
}
fn read_requests(c: &Connection, user: &str) -> Result<Vec<SigningRequest>> {
    let mut q=c.prepare("SELECT r.id,a.handle,b.handle,r.label,r.digest,r.bytes,r.created_at,r.expires_at,r.state,r.receipt_id FROM signature_requests r JOIN accounts a ON a.id=r.sender_id JOIN accounts b ON b.id=r.recipient_id WHERE r.sender_id=?1 OR r.recipient_id=?1 ORDER BY (r.state='pending' AND r.expires_at>unixepoch()) DESC,r.created_at DESC,r.id LIMIT 256")?;
    let result = q
        .query_map([user], |r| {
            let expiry: i64 = r.get(7)?;
            let mut state: String = r.get(8)?;
            if state == "pending" && expiry <= now() {
                state = "expired".into();
            }
            Ok(SigningRequest {
                id: r.get(0)?,
                sender: r.get(1)?,
                recipient: r.get(2)?,
                label: r.get(3)?,
                digest: r.get(4)?,
                bytes: r.get(5)?,
                created_at: r.get(6)?,
                expires_at: expiry,
                state,
                receipt_id: r.get(9)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(result)
}
pub(crate) async fn requests(
    State(s): State<StateData>,
    h: HeaderMap,
) -> Result<Json<Vec<SigningRequest>>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(
        s.store
            .run(move |c| {
                let tx = c.transaction()?;
                Store::recheck(&tx, &p)?;
                read_requests(&tx, &p.user_id)
            })
            .await?,
    ))
}
pub(crate) async fn request_create(
    State(s): State<StateData>,
    h: HeaderMap,
    body: std::result::Result<Json<RequestInput>, JsonRejection>,
) -> Result<(StatusCode, Json<SigningRequest>)> {
    let (p, _) = auth(&s, &h, true).await?;
    let input = decode(body)?;
    let label = digest_input(&input.digest, input.bytes, &input.label)?;
    if !handle(&input.recipient) || input.recipient == p.handle {
        return Err(Failure::INVALID);
    }
    Ok((StatusCode::CREATED,Json(s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;Store::recheck(&tx,&p)?;
        let target:String=tx.query_row("SELECT id FROM accounts WHERE handle=?1 AND enabled=1",[&input.recipient],|r|r.get(0)).optional()?.ok_or(Failure::UNAVAILABLE)?;
        // Bound incoming and outgoing requests; expired history does not count as active.
        let sent:i64=tx.query_row("SELECT count(*) FROM signature_requests WHERE sender_id=?1",[&p.user_id],|r|r.get(0))?;
        if sent>=128{return Err(Failure::LIMIT);}
        for user in [&p.user_id,&target]{
            let active:i64=tx.query_row("SELECT count(*) FROM signature_requests WHERE (sender_id=?1 OR recipient_id=?1) AND state='pending' AND expires_at>?2",params![user,now()],|r|r.get(0))?;
            if active>=20{return Err(Failure::LIMIT);}
        }
        let rid=random_token()[..32].to_owned();let created=now();let expiry=created+604800;
        tx.execute("INSERT INTO signature_requests(id,sender_id,recipient_id,label,digest,bytes,created_at,expires_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",params![rid,p.user_id,target,label,input.digest,input.bytes,created,expiry])?;
        tx.commit()?;
        Ok(SigningRequest{id:rid,sender:p.handle,recipient:input.recipient,label,digest:input.digest,bytes:input.bytes,created_at:created,expires_at:expiry,state:"pending".into(),receipt_id:None})
    }).await?)))
}
pub(crate) async fn request_close(
    State(s): State<StateData>,
    Path(rid): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    if !opaque(&rid) {
        return Err(Failure::UNAVAILABLE);
    }
    s.store.run(move|c|{
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;Store::recheck(&tx,&p)?;
        if tx.execute("UPDATE signature_requests SET state='closed' WHERE id=?1 AND (sender_id=?2 OR recipient_id=?2) AND state='pending'",params![rid,p.user_id])?!=1{return Err(Failure::UNAVAILABLE);}
        tx.commit()?;Ok(())
    }).await?;
    Ok(StatusCode::NO_CONTENT)
}
