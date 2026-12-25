use crate::{
    error::{Failure, Result},
    model::*,
};
use rand::TryRngCore;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng
        .try_fill_bytes(&mut bytes)
        .expect("OS entropy unavailable");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn valid_token(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub(crate) fn hash(s: &str) -> String {
    Sha256::digest(s.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
#[derive(Debug, Clone)]
pub struct Principal {
    pub user_id: String,
    pub handle: String,
    pub(crate) token_hash: String,
    csrf_hash: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub user_id: String,
    pub handle: String,
    pub csrf_token: String,
}
#[derive(Clone)]
pub struct Store(Arc<Mutex<Connection>>);

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let mut c = Connection::open(path)?;
        c.busy_timeout(Duration::from_secs(3))?;
        c.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=256; PRAGMA journal_size_limit=4194304; PRAGMA cache_size=-8192;")?;
        // Enforce a bounded database (page size read from actual DB).
        let page: i64 = c.query_row("PRAGMA page_size", [], |r| r.get(0))?;
        let max_pages = 536_870_912i64 / page;
        c.pragma_update(None, "max_page_count", max_pages)?;
        let actual: i64 = c.query_row("PRAGMA max_page_count", [], |r| r.get(0))?;
        if actual > max_pages {
            return Err(Failure::INTERNAL);
        }
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if !(0..=6).contains(&version) {
            return Err(Failure::INTERNAL);
        }
        if version == 0 {
            tx.execute_batch(include_str!("../migrations/001.sql"))?;
        }
        if version < 2 {
            tx.execute_batch(include_str!("../migrations/002.sql"))?;
            tx.pragma_update(None, "user_version", 2)?;
        }
        if version < 3 {
            crate::ops::check_layout(&tx, 2)?;
            tx.execute_batch(include_str!("../migrations/003.sql"))?;
            tx.pragma_update(None, "user_version", 3)?;
        }
        if version < 4 {
            crate::ops::check_layout(&tx, 3)?;
            tx.execute_batch(include_str!("../migrations/004.sql"))?;
            tx.pragma_update(None, "user_version", 4)?;
        }
        if version < 5 {
            crate::ops::check_layout(&tx, 4)?;
            tx.execute_batch(include_str!("../migrations/005.sql"))?;
            tx.pragma_update(None, "user_version", 5)?;
        }
        if version < 6 {
            crate::ops::check_layout(&tx, 5)?;
            tx.execute_batch(include_str!("../migrations/006.sql"))?;
            tx.pragma_update(None, "user_version", 6)?;
        }
        crate::ops::check_layout(&tx, 6)?;
        tx.commit()?;
        Ok(Self(Arc::new(Mutex::new(c))))
    }
    pub async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let mutex = self.0.clone();
        tokio::task::spawn_blocking(move || {
            let mut guard = mutex.lock().map_err(|_| Failure::INTERNAL)?;
            f(&mut guard)
        })
        .await
        .map_err(|_| Failure::INTERNAL)?
    }
    pub async fn provision(
        &self,
        user: String,
        name: String,
        space: String,
        slug: String,
        title: String,
    ) -> Result<()> {
        if !id(&user)
            || !handle(&name)
            || !id(&space)
            || !space_slug(&slug)
            || title.trim().is_empty()
            || title.chars().count() > 120
        {
            return Err(Failure::INVALID);
        }
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            // No account takeover through upsert or reuse of names. Subsequent spaces are for existing ID provisioning.
            let existing: Option<String> = tx
                .query_row(
                    "SELECT handle FROM accounts WHERE id=?1 AND enabled=1",
                    [&user],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(h) = existing {
                if h != name {
                    return Err(Failure::CONFLICT);
                }
            } else {
                tx.execute(
                    "INSERT INTO accounts(id,handle) VALUES(?1,?2)",
                    params![user, name],
                )?;
            }
            let count: i64 = tx.query_row(
                "SELECT count(*) FROM spaces WHERE owner_id=?1",
                [&user],
                |r| r.get(0),
            )?;
            if count >= 32 {
                return Err(Failure::LIMIT);
            }
            tx.execute(
                "INSERT INTO spaces VALUES(?1,?2,?3,?4)",
                params![space, user, slug, i64::from(count == 0)],
            )?;
            tx.execute(
                "INSERT INTO space_members VALUES(?1,?2,1,1,1)",
                params![space, user],
            )?;
            let content = Content {
                title,
                bio: None,
                template: "Executive".into(),
                ..Content::default()
            };
            if !content.valid() {
                return Err(Failure::INVALID);
            }
            tx.execute(
                "INSERT INTO drafts VALUES(?1,1,?2,'private')",
                params![space, serde_json::to_string(&content)?],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }
    pub async fn issue(&self, user: String, ttl: i64) -> Result<String> {
        if !(60..=86_400).contains(&ttl) {
            return Err(Failure::INVALID);
        }
        let token = random_token();
        let csrf = random_token();
        let th = hash(&token);
        let ch = hash(&csrf);
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let enabled: i64 = tx.query_row(
                "SELECT count(*) FROM accounts WHERE id=?1 AND enabled=1",
                [&user],
                |r| r.get(0),
            )?;
            if enabled != 1 {
                return Err(Failure::UNAVAILABLE);
            }
            let count: i64 = tx.query_row(
                "SELECT count(*) FROM sessions WHERE user_id=?1 AND expires_at>?2",
                params![user, now()],
                |r| r.get(0),
            )?;
            if count >= 16 {
                return Err(Failure::LIMIT);
            }
            tx.execute(
                "INSERT INTO sessions VALUES(?1,?2,?3,?4)",
                params![th, user, ch, now() + ttl],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await?;
        Ok(token)
    }
    pub async fn principal(&self, token: String) -> Result<Principal> {
        if !valid_token(&token) {
            return Err(Failure::UNAUTHORIZED);
        }
        let th = hash(&token);
        self.run(move|c|{
       c.query_row("SELECT a.id,a.handle,s.csrf_hash FROM sessions s JOIN accounts a ON a.id=s.user_id WHERE s.token_hash=?1 AND s.expires_at>?2 AND a.enabled=1",params![th,now()],|r|Ok(Principal{user_id:r.get(0)?,handle:r.get(1)?,csrf_hash:r.get(2)?,token_hash:th.clone()})).optional()?.ok_or(Failure::UNAUTHORIZED)
    }).await
    }
    pub async fn revoke_all(&self, user: String) -> Result<usize> {
        self.run(move |c| Ok(c.execute("DELETE FROM sessions WHERE user_id=?1", [user])?))
            .await
    }
    // Derive a fixed-length token from both the cookie and an independent random
    // per-session secret. Both inputs are fixed-length hex, the prefix is domain separation.
    pub fn csrf(p: &Principal, token: &str) -> String {
        // SHA256 of two fixed-size, high entropy hex strings; secret never leaves database.
        hash(&format!("spyder-id-csrf-v1:{}:{}", p.csrf_hash, token))
    }
    pub fn verify_csrf(p: &Principal, token: &str, csrf: &str) -> bool {
        valid_token(csrf) && bool::from(Self::csrf(p, token).as_bytes().ct_eq(csrf.as_bytes()))
    }
    pub(crate) fn recheck(c: &Connection, p: &Principal) -> Result<()> {
        let ok:i64=c.query_row("SELECT count(*) FROM sessions s JOIN accounts a ON a.id=s.user_id WHERE token_hash=?1 AND user_id=?2 AND expires_at>?3 AND enabled=1 AND csrf_hash=?4",params![p.token_hash,p.user_id,now(),p.csrf_hash],|r|r.get(0))?;
        if ok == 1 {
            Ok(())
        } else {
            Err(Failure::UNAUTHORIZED)
        }
    }
    pub(crate) fn permissions(
        c: &Connection,
        p: &Principal,
        s: &str,
    ) -> Result<(bool, bool, bool)> {
        Self::recheck(c, p)?;
        c.query_row(
            "SELECT m.can_read, m.can_edit, m.can_publish
             FROM space_members m JOIN spaces s ON s.id=m.space_id
             JOIN accounts a ON a.id=s.owner_id AND a.enabled=1
             WHERE m.space_id=?1 AND m.user_id=?2 AND m.can_read=1
             AND NOT EXISTS (SELECT 1 FROM archived_spaces WHERE space_id=s.id)",
            params![s, p.user_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or(Failure::UNAVAILABLE)
    }
    pub(crate) fn read_draft(c: &Connection, s: &str) -> Result<Draft> {
        let (v, content, visibility): (i64, String, String) = c
            .query_row(
                "SELECT version,content,visibility FROM drafts WHERE space_id=?1",
                [s],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .ok_or(Failure::UNAVAILABLE)?;
        Ok(Draft {
            version: v,
            draft: DraftInput {
                content: serde_json::from_str(&content)?,
                visibility: Visibility::parse(&visibility).ok_or(Failure::INTERNAL)?,
            },
        })
    }
    pub async fn draft(&self, p: Principal, s: String) -> Result<Draft> {
        self.run(move |c| {
            let tx = c.transaction()?;
            Self::permissions(&tx, &p, &s)?;
            Self::read_draft(&tx, &s)
        })
        .await
    }
    pub async fn save(
        &self,
        p: Principal,
        s: String,
        expected: i64,
        input: DraftInput,
    ) -> Result<Draft> {
        if expected < 1 || !input.content.valid() {
            return Err(Failure::INVALID);
        }
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let (_, edit, publish) = Self::permissions(&tx, &p, &s)?;
            if !edit {
                return Err(Failure::FORBIDDEN);
            }
            let old = Self::read_draft(&tx, &s)?;
            if old.version != expected {
                return Err(Failure::STALE);
            }
            if !publish && old.draft.visibility != input.visibility {
                return Err(Failure::FORBIDDEN);
            }
            Self::verify_studio_assets(&tx, &s, &input.content)?;
            if old.draft == input {
                return Ok(old);
            }
            let version = expected.checked_add(1).ok_or(Failure::INTERNAL)?;
            tx.execute(
                "UPDATE drafts SET version=?1,content=?2,visibility=?3 WHERE space_id=?4",
                params![
                    version,
                    serde_json::to_string(&input.content)?,
                    input.visibility.as_str(),
                    s
                ],
            )?;
            tx.commit()?;
            Ok(Draft {
                version,
                draft: input,
            })
        })
        .await
    }
    pub async fn publish(&self, p: Principal, s: String, expected: i64) -> Result<Publication> {
        if expected < 1 {
            return Err(Failure::INVALID);
        }
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            if !Self::permissions(&tx, &p, &s)?.2 {
                return Err(Failure::FORBIDDEN);
            }
            let old = Self::read_draft(&tx, &s)?;
            if old.version != expected {
                return Err(Failure::CONFLICT);
            }
            if !old.draft.content.valid() {
                return Err(Failure::INVALID);
            }
            Self::verify_studio_assets(&tx, &s, &old.draft.content)?;
            let mut public_content = old.draft.content;
            if let Some(studio) = &mut public_content.studio {
                if public_content
                    .design
                    .as_ref()
                    .is_some_and(|d| d.cover == Cover::None)
                {
                    studio.cover_image = None;
                }
                if !studio.show_bio {
                    public_content.bio = None;
                }
                if !studio.show_contacts {
                    public_content.phone = None;
                    public_content.email = None;
                }
            }
            tx.execute(
                "INSERT INTO publications VALUES(?1,?2,?3,?4)
             ON CONFLICT(space_id) DO UPDATE SET version=excluded.version,
             content=excluded.content, visibility=excluded.visibility
             WHERE publications.version<>excluded.version",
                params![
                    s,
                    expected,
                    serde_json::to_string(&public_content)?,
                    old.draft.visibility.as_str()
                ],
            )?;
            tx.commit()?;
            Ok(Publication {
                version: expected,
                visibility: old.draft.visibility,
            })
        })
        .await
    }
    pub async fn published(&self, h: String, slug: Option<String>) -> Result<PublicSpace> {
        if !handle(&h) || slug.as_deref().is_some_and(|s| !space_slug(s)) {
            return Err(Failure::UNAVAILABLE);
        }
        self.run(move |c| {
            let (space, content): (String, String) = c
                .query_row(
                    "SELECT s.slug,p.content FROM accounts a JOIN spaces s ON s.owner_id=a.id
         JOIN publications p ON p.space_id=s.id
         WHERE a.handle=?1 AND a.enabled=1
           AND NOT EXISTS (SELECT 1 FROM archived_spaces WHERE space_id=s.id)
           AND ((?2 IS NULL AND s.is_default=1 AND p.visibility='public')
                OR (?2 IS NOT NULL AND s.slug=?2 AND p.visibility IN('public','unlisted')))",
                    params![h, slug],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or(Failure::UNAVAILABLE)?;
            Ok(PublicSpace {
                handle: h,
                space,
                content: serde_json::from_str(&content)?,
            })
        })
        .await
    }
    pub async fn maintenance(&self) -> Result<bool> {
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let now = now();
            let due: i64 =
                tx.query_row("SELECT due FROM jobs WHERE kind='maintenance'", [], |r| {
                    r.get(0)
                })?;
            if due > now {
                return Ok(false);
            }
            tx.execute("DELETE FROM sessions WHERE expires_at<=?1", [now])?;
            tx.execute(
                "DELETE FROM signature_receipts WHERE signature IS NULL AND expires_at<=?1",
                [now],
            )?;
            tx.execute("DELETE FROM identity_flows WHERE expires_at<=?1", [now])?;
            tx.execute(
                "DELETE FROM identity_otp_limits WHERE sent_at<=?1",
                [now - 86400],
            )?;
            tx.execute("DELETE FROM media WHERE expires_at<=?1", [now])?;
            Self::collect_studio_assets(&tx, now)?;
            tx.execute(
                "UPDATE jobs SET due=?1,runs=runs+1 WHERE kind='maintenance'",
                [now + 60],
            )?;
            tx.commit()?;
            Ok(true)
        })
        .await
    }
    pub async fn ready(&self) -> Result<()> {
        self.run(|c| {
            let _: i64 = c.query_row("SELECT count(*) FROM jobs", [], |r| r.get(0))?;
            Ok(())
        })
        .await
    }
    pub async fn put_media(&self, p: Principal, body: Vec<u8>) -> Result<String> {
        if body.is_empty() || body.len() > 2_097_152 {
            return Err(Failure::INVALID);
        }
        let id = random_token();
        let output = id.clone();
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Self::recheck(&tx, &p)?;
            let (n, bytes): (i64, i64) = tx.query_row(
                "SELECT count(*),coalesce(sum(length(body)),0) FROM media WHERE owner_id=?1",
                [&p.user_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if n >= 16 || bytes + body.len() as i64 > 16_777_216 {
                return Err(Failure::LIMIT);
            }
            tx.execute(
                "INSERT INTO media VALUES(?1,?2,?3,?4)",
                params![id, p.user_id, body, now() + 86_400],
            )?;
            tx.commit()?;
            Ok(output)
        })
        .await
    }
    pub async fn media(&self, p: Principal, id: String) -> Result<Vec<u8>> {
        self.run(move |c| {
            let tx = c.transaction()?;
            Self::recheck(&tx, &p)?;
            tx.query_row(
                "SELECT body FROM media WHERE id=?1 AND owner_id=?2 AND expires_at>?3",
                params![id, p.user_id, now()],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(Failure::UNAVAILABLE)
        })
        .await
    }
    pub async fn delete_media(&self, p: Principal, id: String) -> Result<()> {
        self.run(move |c| {
            let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
            Self::recheck(&tx, &p)?;
            if tx.execute(
                "DELETE FROM media WHERE id=?1 AND owner_id=?2",
                params![id, p.user_id],
            )? != 1
            {
                return Err(Failure::UNAVAILABLE);
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }
}
