//! Space creation, lifecycle, directory and membership management.
//! All permissions are rechecked in the transaction which touches the data.

use crate::{
    error::{Failure, Result},
    http::{StateData, auth, decode, space_id},
    model::{Content, Publication, PublishInput, SpaceSummary, Visibility, handle, space_slug},
    store::{Principal, Store, random_token},
};
use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateInput {
    slug: String,
    content: Content,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PublicLink {
    slug: String,
    title: String,
    is_default: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GrantInput {
    edit: bool,
    publish: bool,
}
#[derive(Serialize)]
pub(crate) struct Member {
    handle: String,
    permissions: Vec<&'static str>,
}

fn permission_names(edit: bool, publish: bool) -> Vec<&'static str> {
    let mut names = vec!["readDraft"];
    if edit {
        names.push("edit");
    }
    if publish {
        names.push("publish");
    }
    names
}

fn visibility(value: String) -> Result<Visibility> {
    Visibility::parse(&value).ok_or(Failure::INTERNAL)
}

impl Store {
    pub async fn spaces(&self, p: Principal) -> Result<Vec<SpaceSummary>> {
        self.run(move |c| {
            let tx = c.transaction()?;
            Self::recheck(&tx, &p)?;
            let mut query = tx.prepare(
                "SELECT s.id, s.slug, s.is_default, s.owner_id=?1, a.handle,
                        m.can_edit, m.can_publish, d.version, d.visibility, d.content,
                        pub.version, pub.visibility, ar.space_id IS NOT NULL
                 FROM space_members m
                 JOIN spaces s ON s.id=m.space_id
                 JOIN accounts a ON a.id=s.owner_id AND a.enabled=1
                 JOIN drafts d ON d.space_id=s.id
                 LEFT JOIN publications pub ON pub.space_id=s.id
                 LEFT JOIN archived_spaces ar ON ar.space_id=s.id
                 WHERE m.user_id=?1 AND m.can_read=1 AND (ar.space_id IS NULL OR s.owner_id=?1)
                 ORDER BY s.owner_id=?1 DESC, ar.space_id IS NOT NULL,
                          s.is_default DESC, a.handle, s.slug LIMIT 128",
            )?;
            let mut rows = query.query([&p.user_id])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                let owner: bool = row.get(3)?;
                let archived: bool = row.get(12)?;
                let content: Content = serde_json::from_str(&row.get::<_, String>(9)?)?;
                let publication = match row.get::<_, Option<i64>>(10)? {
                    Some(version) => Some(Publication {
                        version,
                        visibility: visibility(row.get(11)?)?,
                    }),
                    None => None,
                };
                out.push(SpaceSummary {
                    space_id: row.get(0)?,
                    slug: row.get(1)?,
                    is_default: row.get(2)?,
                    owner,
                    handle: row.get(4)?,
                    permissions: permission_names(
                        row.get::<_, bool>(5)? && !archived,
                        row.get::<_, bool>(6)? && !archived,
                    ),
                    version: row.get(7)?,
                    visibility: visibility(row.get(8)?)?,
                    title: content.title.clone(),
                    content,
                    publication,
                    archived: owner.then_some(archived),
                });
            }
            Ok(out)
        })
        .await
    }

    async fn create_space(&self, p: Principal, input: CreateInput) -> Result<SpaceSummary> {
        if !space_slug(&input.slug)
            || !input.content.valid()
            || input
                .content
                .studio
                .as_ref()
                .is_some_and(|s| s.asset_ids().next().is_some())
        {
            return Err(Failure::INVALID);
        }
        let id = random_token();
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Self::recheck(&tx, &p)?;
            let count: i64 = tx.query_row(
                "SELECT count(*) FROM spaces WHERE owner_id=?1",
                [&p.user_id],
                |r| r.get(0),
            )?;
            if count >= 32 {
                return Err(Failure::LIMIT);
            }
            let added = tx.execute(
                "INSERT INTO spaces(id,owner_id,slug,is_default) VALUES (?1,?2,?3,?4)
                 ON CONFLICT(owner_id,slug) DO NOTHING",
                params![id, p.user_id, input.slug, count == 0],
            )?;
            if added == 0 {
                return Err(Failure::CONFLICT);
            }
            tx.execute(
                "INSERT INTO space_members VALUES (?1,?2,1,1,1)",
                params![id, p.user_id],
            )?;
            tx.execute(
                "INSERT INTO drafts VALUES (?1,1,?2,'private')",
                params![id, serde_json::to_string(&input.content)?],
            )?;
            tx.commit()?;
            Ok(SpaceSummary {
                space_id: id,
                slug: input.slug,
                handle: p.handle,
                owner: true,
                is_default: count == 0,
                archived: Some(false),
                version: 1,
                visibility: Visibility::Private,
                permissions: permission_names(true, true),
                title: input.content.title.clone(),
                content: input.content,
                publication: None,
            })
        })
        .await
    }

    async fn directory(&self, name: String) -> Result<Vec<PublicLink>> {
        if !handle(&name) {
            return Err(Failure::UNAVAILABLE);
        }
        self.run(move |c| {
            // Only publication snapshots are used. No draft titles or unlisted URLs.
            let mut query = c.prepare(
                "SELECT s.slug,s.is_default,p.content FROM accounts a
                 JOIN spaces s ON s.owner_id=a.id
                 JOIN publications p ON p.space_id=s.id AND p.visibility='public'
                 WHERE a.handle=?1 AND a.enabled=1
                   AND NOT EXISTS (SELECT 1 FROM archived_spaces WHERE space_id=s.id)
                 ORDER BY s.is_default DESC,s.slug LIMIT 32",
            )?;
            let mut rows = query.query([name])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                let content: Content = serde_json::from_str(&row.get::<_, String>(2)?)?;
                out.push(PublicLink {
                    slug: row.get(0)?,
                    is_default: row.get(1)?,
                    title: content.title,
                });
            }
            if out.is_empty() {
                return Err(Failure::UNAVAILABLE);
            }
            Ok(out)
        })
        .await
    }

    async fn unpublish(&self, p: Principal, s: String, expected: i64) -> Result<()> {
        if expected < 1 {
            return Err(Failure::INVALID);
        }
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if !Self::permissions(&tx, &p, &s)?.2 {
                return Err(Failure::FORBIDDEN);
            }
            let draft = Self::read_draft(&tx, &s)?;
            if draft.version != expected {
                return Err(Failure::CONFLICT);
            }
            if tx.execute("DELETE FROM publications WHERE space_id=?1", [&s])? > 0 {
                // A delayed request to publish a pre-withdrawal version must fail.
                let next = expected.checked_add(1).ok_or(Failure::INTERNAL)?;
                tx.execute(
                    "UPDATE drafts SET version=?1 WHERE space_id=?2",
                    params![next, s],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    async fn archive(&self, p: Principal, s: String, expected: i64, archive: bool) -> Result<()> {
        if expected < 1 {
            return Err(Failure::INVALID);
        }
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Self::recheck(&tx, &p)?;
            let (default, archived, version): (bool, bool, i64) = tx
                .query_row(
                    "SELECT s.is_default, ar.space_id IS NOT NULL, d.version FROM spaces s
                 JOIN drafts d ON s.id=d.space_id LEFT JOIN archived_spaces ar ON ar.space_id=s.id
                 WHERE s.id=?1 AND s.owner_id=?2",
                    params![s, p.user_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?
                .ok_or(Failure::UNAVAILABLE)?;
            if default || archived == archive || version != expected {
                return Err(Failure::CONFLICT);
            }
            if archive {
                tx.execute("INSERT INTO archived_spaces(space_id) VALUES (?1)", [&s])?;
            } else {
                tx.execute("DELETE FROM archived_spaces WHERE space_id=?1", [&s])?;
            }
            tx.execute("DELETE FROM publications WHERE space_id=?1", [&s])?;
            let next = version.checked_add(1).ok_or(Failure::INTERNAL)?;
            tx.execute(
                "UPDATE drafts SET version=?1,visibility='private' WHERE space_id=?2",
                params![next, s],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    fn check_owner(c: &Connection, p: &Principal, s: &str) -> Result<()> {
        Self::permissions(c, p, s)?;
        let owner: bool = c.query_row(
            "SELECT owner_id=?1 FROM spaces WHERE id=?2",
            params![p.user_id, s],
            |r| r.get(0),
        )?;
        if !owner {
            return Err(Failure::FORBIDDEN);
        }
        Ok(())
    }

    async fn members(&self, p: Principal, s: String) -> Result<Vec<Member>> {
        self.run(move |c| {
            let tx = c.transaction()?;
            Self::check_owner(&tx, &p, &s)?;
            let mut q = tx.prepare(
                "SELECT a.handle,m.can_edit,m.can_publish FROM space_members m
                 JOIN accounts a ON a.id=m.user_id AND a.enabled=1
                 WHERE m.space_id=?1 AND m.user_id<>?2 AND m.can_read=1 ORDER BY a.handle",
            )?;
            let iter = q.query_map(params![s, p.user_id], |row| {
                Ok(Member {
                    handle: row.get(0)?,
                    permissions: permission_names(row.get(1)?, row.get(2)?),
                })
            })?;
            Ok(iter.collect::<rusqlite::Result<_>>()?)
        })
        .await
    }

    async fn grant(
        &self,
        p: Principal,
        s: String,
        name: String,
        grant: GrantInput,
    ) -> Result<Member> {
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Self::check_owner(&tx, &p, &s)?;
            if !handle(&name) || name == p.handle {
                return Err(Failure::INVALID);
            }
            let user: String = tx
                .query_row(
                    "SELECT id FROM accounts WHERE handle=?1 AND enabled=1",
                    [&name],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or(Failure::UNAVAILABLE)?;
            let already: bool = tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM space_members WHERE space_id=?1 AND user_id=?2)",
                params![s, user],
                |r| r.get(0),
            )?;
            if !already {
                let team: i64 = tx.query_row(
                    "SELECT count(*) FROM space_members WHERE space_id=?1 AND user_id<>?2",
                    params![s, p.user_id],
                    |r| r.get(0),
                )?;
                // Leave room for up to 32 owned spaces in the recipient's dashboard.
                let shared: i64 = tx.query_row(
                    "SELECT count(*) FROM space_members m JOIN spaces s ON s.id=m.space_id
                     WHERE m.user_id=?1 AND s.owner_id<>?1",
                    [&user],
                    |r| r.get(0),
                )?;
                if team >= 64 || shared >= 96 {
                    return Err(Failure::LIMIT);
                }
            }
            tx.execute(
                "INSERT INTO space_members VALUES (?1,?2,1,?3,?4)
                 ON CONFLICT(space_id,user_id) DO UPDATE SET can_read=1,
                 can_edit=excluded.can_edit,can_publish=excluded.can_publish",
                params![s, user, grant.edit, grant.publish],
            )?;
            tx.commit()?;
            Ok(Member {
                handle: name,
                permissions: permission_names(grant.edit, grant.publish),
            })
        })
        .await
    }

    async fn revoke(&self, p: Principal, s: String, name: String) -> Result<()> {
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Self::check_owner(&tx, &p, &s)?;
            if !handle(&name) || name == p.handle {
                return Err(Failure::INVALID);
            }
            let removed = tx.execute(
                "DELETE FROM space_members WHERE space_id=?1 AND user_id<>?2
                 AND user_id=(SELECT id FROM accounts WHERE handle=?3)",
                params![s, p.user_id, name],
            )?;
            if removed == 0 {
                return Err(Failure::UNAVAILABLE);
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }
}

pub(crate) async fn create(
    State(s): State<StateData>,
    h: HeaderMap,
    b: std::result::Result<Json<CreateInput>, JsonRejection>,
) -> Result<(StatusCode, Json<SpaceSummary>)> {
    let (p, _) = auth(&s, &h, true).await?;
    Ok((
        StatusCode::CREATED,
        Json(s.store.create_space(p, decode(b)?).await?),
    ))
}
pub(crate) async fn directory(
    State(s): State<StateData>,
    Path(name): Path<String>,
) -> Result<Json<Vec<PublicLink>>> {
    Ok(Json(s.store.directory(name).await?))
}
pub(crate) async fn unpublish(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
    b: std::result::Result<Json<PublishInput>, JsonRejection>,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store
        .unpublish(p, space_id(id)?, decode(b)?.expected_version)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn archive(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
    b: std::result::Result<Json<PublishInput>, JsonRejection>,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store
        .archive(p, space_id(id)?, decode(b)?.expected_version, true)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn restore(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
    b: std::result::Result<Json<PublishInput>, JsonRejection>,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store
        .archive(p, space_id(id)?, decode(b)?.expected_version, false)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
pub(crate) async fn members(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Json<Vec<Member>>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(s.store.members(p, space_id(id)?).await?))
}
pub(crate) async fn grant(
    State(s): State<StateData>,
    Path((id, name)): Path<(String, String)>,
    h: HeaderMap,
    b: std::result::Result<Json<GrantInput>, JsonRejection>,
) -> Result<Json<Member>> {
    let (p, _) = auth(&s, &h, true).await?;
    Ok(Json(
        s.store.grant(p, space_id(id)?, name, decode(b)?).await?,
    ))
}
pub(crate) async fn revoke(
    State(s): State<StateData>,
    Path((id, name)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    s.store.revoke(p, space_id(id)?, name).await?;
    Ok(StatusCode::NO_CONTENT)
}
