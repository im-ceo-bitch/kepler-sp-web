use crate::error::{Failure, Result};
use rusqlite::{Connection, OpenFlags, backup::Backup};
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    fs::{self, OpenOptions},
    path::{Path, PathBuf},
    time::Duration,
};

pub fn private_dir(p: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(p).map_err(|_| Failure::INTERNAL)?;
    let m = fs::symlink_metadata(p).map_err(|_| Failure::INTERNAL)?;
    if !m.is_dir() || m.file_type().is_symlink() {
        return Err(Failure::INTERNAL);
    }
    #[cfg(unix)]
    if m.permissions().mode() & 0o077 != 0 {
        return Err(Failure::INTERNAL);
    }
    Ok(())
}
pub fn create_private(path: &Path) -> Result<()> {
    let mut o = OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    o.mode(0o600);
    o.open(path).map_err(|_| Failure::INTERNAL)?;
    Ok(())
}
pub fn ensure_db(data: &Path) -> Result<PathBuf> {
    private_dir(data)?;
    let db = data.join("spyder.sqlite");
    if !db.exists() {
        create_private(&db)?
    }
    existing_db(data)
}
pub fn existing_db(data: &Path) -> Result<PathBuf> {
    // Do not create or migrate a database as a side effect of backup.
    let dm = fs::symlink_metadata(data).map_err(|_| Failure::INTERNAL)?;
    if !dm.is_dir() || dm.file_type().is_symlink() {
        return Err(Failure::INTERNAL);
    }
    #[cfg(unix)]
    if dm.permissions().mode() & 0o077 != 0 {
        return Err(Failure::INTERNAL);
    }
    let db = data.join("spyder.sqlite");
    let m = fs::symlink_metadata(&db).map_err(|_| Failure::INTERNAL)?;
    if !m.is_file() || m.file_type().is_symlink() {
        return Err(Failure::INTERNAL);
    }
    #[cfg(unix)]
    if m.permissions().mode() & 0o077 != 0 {
        return Err(Failure::INTERNAL);
    }
    Ok(db)
}
// Validate the expected tables and columns independently of the schema number.
// A truncated or unrelated SQLite file can pass integrity_check.
pub(crate) fn check_layout(c: &Connection, schema: i64) -> Result<()> {
    for projection in [
        "id,handle,enabled FROM accounts",
        "token_hash,user_id,csrf_hash,expires_at FROM sessions",
        "id,owner_id,slug,is_default FROM spaces",
        "space_id,user_id,can_read,can_edit,can_publish FROM space_members",
        "space_id,version,content,visibility FROM drafts",
        "space_id,version,content,visibility FROM publications",
        "id,owner_id,body,expires_at FROM media",
        "kind,due,runs FROM jobs",
    ] {
        c.prepare(&format!("SELECT {projection} LIMIT 0"))?;
    }
    if schema >= 2 {
        c.prepare("SELECT user_id,access_hash,recovery_hash FROM local_credentials LIMIT 0")?;
        c.prepare("SELECT space_id FROM archived_spaces LIMIT 0")?;
    }
    if schema >= 3 {
        c.prepare("SELECT id,space_id,body,staged_until FROM studio_assets LIMIT 0")?;
    }
    if schema >= 4 {
        c.prepare("SELECT id,space_id,label,created_at,revoked FROM card_links LIMIT 0")?;
    }
    if schema >= 5 {
        c.prepare("SELECT id,sender_id,recipient_id,label,digest,bytes,created_at,expires_at,state,receipt_id FROM signature_requests LIMIT 0")?;
        c.prepare("SELECT id,owner_id,space_id,request_id,label,proof,created_at,expires_at,signature,revoked_at FROM signature_receipts LIMIT 0")?;
    }
    if schema >= 6 {
        for projection in [
            "account_id,webauthn_handle,created_at,ed25519_key,key_bound_at FROM universal_identities",
            "id,account_id,credential,label,created_at,last_used,revoked FROM identity_passkeys",
            "token_hash,id,method,channel,authenticated_at,credential_id FROM identity_sessions",
            "id,kind,account_id,session_hash,channel,data,expires_at,attempts FROM identity_flows",
            "provider,subject,account_id,created_at,last_used FROM identity_methods",
            "id,account_id,event,created_at FROM identity_events",
            "address_hash,sent_at,count FROM identity_otp_limits",
        ] {
            c.prepare(&format!("SELECT {projection} LIMIT 0"))?;
        }
    }
    Ok(())
}
pub fn validate(c: &Connection) -> Result<()> {
    let schema: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if !matches!(schema, 1..=6) {
        return Err(Failure::INTERNAL);
    }
    check_layout(c, schema)?;
    let check: String = c.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if check != "ok" {
        return Err(Failure::INTERNAL);
    }
    let mut q = c.prepare("PRAGMA foreign_key_check")?;
    if q.query([])?.next()?.is_some() {
        return Err(Failure::INTERNAL);
    }
    Ok(())
}
pub fn backup(source: &Path, destination: &Path) -> Result<()> {
    let src = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    src.busy_timeout(Duration::from_secs(3))?;
    // Refuse stale SQLite sidecars belonging to another database.
    for suffix in ["-wal", "-shm", "-journal"] {
        let mut name = destination.as_os_str().to_os_string();
        name.push(suffix);
        if fs::symlink_metadata(PathBuf::from(name)).is_ok() {
            return Err(Failure::INTERNAL);
        }
    }
    create_private(destination)?;
    let result = (|| {
        let mut dest = Connection::open_with_flags(destination, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        dest.busy_timeout(Duration::from_secs(3))?;
        // One bounded step takes a consistent SQLite snapshot; BUSY/LOCKED fails
        // explicitly so an operator can retry rather than waiting indefinitely.
        let backup = Backup::new(&src, &mut dest)?;
        if !matches!(backup.step(-1)?, rusqlite::backup::StepResult::Done) {
            return Err(Failure::INTERNAL);
        }
        drop(backup);
        dest.execute_batch("PRAGMA journal_mode=DELETE;")?;
        validate(&dest)
    })();
    if result.is_err() {
        let _ = fs::remove_file(destination);
    }
    result
}
// Restore to an empty new path only. Never overwrite an active database.
// Sessions copied in the snapshot are revoked before starting the restored service.
pub fn restore(source: &Path, destination: &Path) -> Result<()> {
    let check = Connection::open_with_flags(source, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    validate(&check)?;
    drop(check);
    backup(source, destination)?;
    let result = (|| {
        let mut c = Connection::open_with_flags(destination, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let tx = c.transaction()?;
        if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? >= 6 {
            tx.execute("DELETE FROM identity_flows", [])?;
        }
        // SQLite foreign key enforcement must also be enabled for restore.
        if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? >= 6 {
            tx.execute("DELETE FROM identity_sessions", [])?;
        }
        tx.execute("DELETE FROM sessions", [])?;
        tx.commit()?;
        validate(&c)
    })();
    if result.is_err() {
        let _ = fs::remove_file(destination);
    }
    result
}
