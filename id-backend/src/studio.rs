//! Space-scoped image storage. Published reads use the immutable publication,
//! never an uploaded image ID alone or a draft.
use crate::{
    error::{Failure, Result},
    model::{Content, handle, space_slug},
    store::{Principal, Store, now, random_token, valid_token},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};

impl Store {
    pub(crate) fn verify_studio_assets(
        c: &Connection,
        space: &str,
        content: &Content,
    ) -> Result<()> {
        if let Some(studio) = &content.studio {
            for id in studio.asset_ids() {
                let found: bool = c.query_row(
                    "SELECT EXISTS(SELECT 1 FROM studio_assets WHERE space_id=?1 AND id=?2)",
                    params![space, id],
                    |r| r.get(0),
                )?;
                if !found {
                    return Err(Failure::INVALID);
                }
            }
        }
        Ok(())
    }
    // Old and current published images remain alive while referenced, even if a
    // different image has already replaced them in the draft.
    pub(crate) fn collect_studio_assets(c: &Connection, time: i64) -> Result<()> {
        c.execute("DELETE FROM studio_assets WHERE staged_until<=?1
            AND NOT EXISTS(SELECT 1 FROM drafts d, json_tree(d.content,'$.studio') j
                WHERE d.space_id=studio_assets.space_id AND j.key IN ('avatar','coverImage','backgroundImage','image') AND j.atom=studio_assets.id)
            AND NOT EXISTS(SELECT 1 FROM publications p, json_tree(p.content,'$.studio') j
                WHERE p.space_id=studio_assets.space_id AND j.key IN ('avatar','coverImage','backgroundImage','image') AND j.atom=studio_assets.id)",[time])?;
        Ok(())
    }
    pub(crate) async fn studio_upload(
        &self,
        p: Principal,
        space: String,
        body: Vec<u8>,
    ) -> Result<String> {
        let id = random_token();
        let result = id.clone();
        self.run(move |c|{
            let tx=c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if !Self::permissions(&tx,&p,&space)?.1 {return Err(Failure::FORBIDDEN);}
            Self::collect_studio_assets(&tx,now())?;
            let (count,bytes):(i64,i64)=tx.query_row("SELECT count(*),coalesce(sum(length(body)),0) FROM studio_assets WHERE space_id=?1",[&space],|r|Ok((r.get(0)?,r.get(1)?)))?;
            let owner_bytes:i64=tx.query_row("SELECT coalesce(sum(length(a.body)),0) FROM studio_assets a JOIN spaces s ON s.id=a.space_id WHERE s.owner_id=(SELECT owner_id FROM spaces WHERE id=?1)",[&space],|r|r.get(0))?;
            let size=body.len() as i64;
            if count>=64 || bytes+size>16*1024*1024 || owner_bytes+size>64*1024*1024 {return Err(Failure::LIMIT);}
            tx.execute("INSERT INTO studio_assets VALUES(?1,?2,?3,?4)",params![id,space,body,now()+86400])?;
            tx.commit()?;
            Ok(())
        }).await?;
        Ok(result)
    }
    pub(crate) async fn studio_private(
        &self,
        p: Principal,
        space: String,
        id: String,
    ) -> Result<Vec<u8>> {
        if !valid_token(&id) {
            return Err(Failure::UNAVAILABLE);
        }
        self.run(move |c| {
            let tx = c.transaction()?;
            Self::permissions(&tx, &p, &space)?;
            tx.query_row(
                "SELECT body FROM studio_assets WHERE space_id=?1 AND id=?2",
                params![space, id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(Failure::UNAVAILABLE)
        })
        .await
    }
    pub(crate) async fn studio_public(
        &self,
        h: String,
        slug: String,
        id: String,
    ) -> Result<Vec<u8>> {
        if !handle(&h) || !space_slug(&slug) || !valid_token(&id) {
            return Err(Failure::UNAVAILABLE);
        }
        self.run(move |c|{
            let tx=c.transaction()?;
            let (space,json):(String,String)=tx.query_row("SELECT s.id,p.content FROM spaces s JOIN accounts a ON a.id=s.owner_id
                JOIN publications p ON p.space_id=s.id WHERE a.handle=?1 AND a.enabled=1 AND s.slug=?2
                AND p.visibility IN('public','unlisted') AND NOT EXISTS(SELECT 1 FROM archived_spaces WHERE space_id=s.id)",params![h,slug],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.ok_or(Failure::UNAVAILABLE)?;
            let content:Content=serde_json::from_str(&json)?;
            if !content.studio.as_ref().is_some_and(|s|s.asset_ids().any(|x|x==id)) {return Err(Failure::UNAVAILABLE);}
            tx.query_row("SELECT body FROM studio_assets WHERE space_id=?1 AND id=?2",params![space,id],|r|r.get(0)).optional()?.ok_or(Failure::UNAVAILABLE)
        }).await
    }
}
