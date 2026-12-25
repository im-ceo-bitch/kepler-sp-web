//! Revocable public pointers for physical cards. A tag is never evidence of identity.
use crate::{
    error::{Failure, Result},
    http::{StateData, auth, decode, space_id},
    model::PublicSpace,
    store::{Principal, Store, now, random_token},
};
use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CardLink {
    id: String,
    label: String,
    created_at: i64,
    revoked: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateCard {
    label: String,
}
fn valid_card(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn owner(c: &Connection, p: &Principal, space: &str) -> Result<()> {
    Store::recheck(c, p)?;
    let allowed: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM spaces s JOIN accounts a ON a.id=s.owner_id
        WHERE s.id=?1 AND s.owner_id=?2 AND a.enabled=1)",
        params![space, p.user_id],
        |r| r.get(0),
    )?;
    if allowed {
        Ok(())
    } else {
        Err(Failure::UNAVAILABLE)
    }
}
impl Store {
    async fn cards(&self, p: Principal, space: String) -> Result<Vec<CardLink>> {
        self.run(move |c| {
            let tx=c.transaction()?;
            owner(&tx,&p,&space)?;
            let mut q=tx.prepare("SELECT id,label,created_at,revoked FROM card_links WHERE space_id=?1 ORDER BY revoked,created_at DESC,id")?;
            let rows=q.query_map([space],|r| Ok(CardLink{id:r.get(0)?,label:r.get(1)?,created_at:r.get(2)?,revoked:r.get(3)?}))?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        }).await
    }
    async fn create_card(
        &self,
        p: Principal,
        space: String,
        input: CreateCard,
    ) -> Result<CardLink> {
        let label = input.label.trim().to_owned();
        if label.is_empty()
            || label.chars().count() > 60
            || input.label.chars().any(char::is_control)
        {
            return Err(Failure::INVALID);
        }
        let id = random_token()[..32].to_owned();
        self.run(move |c| {
            let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            owner(&tx,&p,&space)?;
            let published:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM publications p WHERE p.space_id=?1
                AND p.visibility IN ('public','unlisted') AND NOT EXISTS(SELECT 1 FROM archived_spaces WHERE space_id=?1))",[&space],|r|r.get(0))?;
            if !published {return Err(Failure::CONFLICT);}
            let (total,active):(i64,i64)=tx.query_row("SELECT count(*),coalesce(sum(1-revoked),0) FROM card_links WHERE space_id=?1",[&space],|r|Ok((r.get(0)?,r.get(1)?)))?;
            if total>=64 || active>=10 {return Err(Failure::LIMIT);}
            let created_at=now();
            tx.execute("INSERT INTO card_links(id,space_id,label,created_at) VALUES(?1,?2,?3,?4)",params![id,space,label,created_at])?;
            tx.commit()?;
            Ok(CardLink{id,label,created_at,revoked:false})
        }).await
    }
    async fn revoke_card(&self, p: Principal, space: String, id: String) -> Result<()> {
        if !valid_card(&id) {
            return Err(Failure::UNAVAILABLE);
        }
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            owner(&tx, &p, &space)?;
            let changed = tx.execute(
                "UPDATE card_links SET revoked=1 WHERE id=?1 AND space_id=?2",
                params![id, space],
            )?;
            if changed != 1 {
                return Err(Failure::UNAVAILABLE);
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }
    async fn resolve_card(&self, id: String) -> Result<PublicSpace> {
        if !valid_card(&id) {
            return Err(Failure::UNAVAILABLE);
        }
        self.run(move |c| {
            let (handle,space,content):(String,String,String)=c.query_row(
                "SELECT a.handle,s.slug,p.content FROM card_links k
                 JOIN spaces s ON s.id=k.space_id JOIN accounts a ON a.id=s.owner_id
                 JOIN publications p ON p.space_id=s.id
                 WHERE k.id=?1 AND k.revoked=0 AND a.enabled=1 AND p.visibility IN ('public','unlisted')
                 AND NOT EXISTS(SELECT 1 FROM archived_spaces WHERE space_id=s.id)",
                [id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?.ok_or(Failure::UNAVAILABLE)?;
            Ok(PublicSpace{handle,space,content:serde_json::from_str(&content)?})
        }).await
    }
}
pub(crate) async fn list(
    State(s): State<StateData>,
    Path(space): Path<String>,
    h: HeaderMap,
) -> Result<Json<Vec<CardLink>>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(s.store.cards(p, space_id(space)?).await?))
}
pub(crate) async fn create(
    State(s): State<StateData>,
    Path(space): Path<String>,
    h: HeaderMap,
    body: std::result::Result<Json<CreateCard>, JsonRejection>,
) -> Result<(StatusCode, Json<CardLink>)> {
    let (p, _) = auth(&s, &h, true).await?;
    Ok((
        StatusCode::CREATED,
        Json(
            s.store
                .create_card(p, space_id(space)?, decode(body)?)
                .await?,
        ),
    ))
}
pub(crate) async fn revoke(
    State(s): State<StateData>,
    Path((space, id)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store.revoke_card(p, space_id(space)?, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn resolve(
    State(s): State<StateData>,
    Path(id): Path<String>,
) -> Result<Json<PublicSpace>> {
    Ok(Json(s.store.resolve_card(id).await?))
}
