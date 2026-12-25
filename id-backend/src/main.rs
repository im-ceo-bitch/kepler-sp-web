use spyder_id_runtime::{
    error::{Failure, Result},
    http::{StateData, router},
    ops,
    store::Store,
};
use std::{
    env,
    net::{Ipv4Addr, SocketAddrV4},
    path::PathBuf,
    time::Duration,
};

fn config() -> Result<(String, PathBuf, u16, String, String)> {
    let mode = env::var("SPYDER_ENV").unwrap_or_else(|_| "dev".into());
    let production_approved = mode == "production"
        && env::var("SPYDER_LAUNCH_APPROVED").as_deref() == Ok("1")
        && env::var("SPYDER_WEB_ORIGIN").as_deref() == Ok("https://id.spyder.ac")
        && env::var("SPYDER_TEST_FIXTURES").as_deref() != Ok("1");
    if !["dev", "staging"].contains(&mode.as_str()) && !production_approved {
        eprintln!("Production is disabled until identity integration and staging approval");
        return Err(Failure::INVALID);
    }
    let data = env::var("SPYDER_DATA_DIR")
        .map(PathBuf::from)
        .map_err(|_| Failure::INVALID)?;
    if !data.is_absolute() {
        return Err(Failure::INVALID);
    }
    let port = env::var("SPYDER_PORT")
        .unwrap_or_else(|_| "4180".into())
        .parse::<u16>()
        .map_err(|_| Failure::INVALID)?;
    if port == 0 {
        return Err(Failure::INVALID);
    }
    // Only loopback network binding. Staging ingress requires exact host, TLS
    // and private access at the proxy. No serving on wildcard.
    let host = format!("127.0.0.1:{port}");
    let origin = format!("http://{host}");
    let scoped = data.join(&mode);
    Ok((mode, scoped, port, host, origin))
}
#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("Spyder runtime: {}", e.1);
        std::process::exit(1)
    }
}
async fn run() -> Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let (mode, data, port, host, origin) = config()?;
    // Backup/restore CLI never opens or migrates the destination implicitly.
    if args.first().is_some_and(|s| s == "restore") {
        if args.len() != 2 || !PathBuf::from(&args[1]).is_absolute() {
            return Err(Failure::INVALID);
        }
        ops::private_dir(&data)?;
        let dest = data.join("spyder.sqlite");
        ops::restore(&PathBuf::from(&args[1]), &dest)?;
        println!("Restored and validated new database; sessions revoked");
        return Ok(());
    }
    if args.first().is_some_and(|s| s == "backup") {
        if args.len() != 2 || !PathBuf::from(&args[1]).is_absolute() {
            return Err(Failure::INVALID);
        }
        let path = ops::existing_db(&data)?;
        ops::backup(&path, &PathBuf::from(&args[1]))?;
        println!("Backup validated");
        return Ok(());
    }
    let fixture = mode == "dev" || env::var("SPYDER_TEST_FIXTURES").as_deref() == Ok("1");
    let path = match args.first().map(String::as_str) {
        Some("serve") if args.len() == 1 => ops::ensure_db(&data)?,
        Some("provision-test") if args.len() == 6 && fixture => ops::ensure_db(&data)?,
        Some("issue-test-session") if args.len() == 2 && fixture => ops::existing_db(&data)?,
        Some("revoke-sessions") if args.len() == 2 => ops::existing_db(&data)?,
        _ => return Err(Failure::INVALID),
    };
    let store = Store::open(&path)?;
    match args.first().map(String::as_str) {
        Some("serve") if args.len() == 1 => {
            let mut state = StateData::new(store.clone(), host.clone(), origin);
            match env::var("SPYDER_WEB_ORIGIN") {
                Ok(public) if mode == "dev" || public.starts_with("https://") => {
                    state = state.with_web_accounts(public)?;
                }
                Err(env::VarError::NotPresent) => {}
                _ => return Err(Failure::INVALID),
            }
            let listener =
                tokio::net::TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port))
                    .await
                    .map_err(|_| Failure::INTERNAL)?;
            let worker = store.clone();
            let task = tokio::spawn(async move {
                let mut timer = tokio::time::interval(Duration::from_secs(30));
                timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    timer.tick().await;
                    if worker.maintenance().await.is_err() {
                        eprintln!("runtime maintenance failed");
                    }
                }
            });
            println!("Spyder ID {mode} listening on {host}");
            let served = axum::serve(listener, router(state))
                .with_graceful_shutdown(shutdown())
                .await;
            task.abort();
            served.map_err(|_| Failure::INTERNAL)
        }
        Some("provision-test")
            if args.len() == 6
                && (mode == "dev" || env::var("SPYDER_TEST_FIXTURES").as_deref() == Ok("1")) =>
        {
            store
                .provision(
                    args[1].clone(),
                    args[2].clone(),
                    args[3].clone(),
                    args[4].clone(),
                    args[5].clone(),
                )
                .await?;
            println!("Provisioned private test space");
            Ok(())
        }
        Some("issue-test-session")
            if args.len() == 2
                && (mode == "dev" || env::var("SPYDER_TEST_FIXTURES").as_deref() == Ok("1")) =>
        {
            let token = store.issue(args[1].clone(), 3600).await?;
            // Explicit test-only command. stdout is a credential; do not capture into logs.
            println!("{token}");
            Ok(())
        }
        Some("revoke-sessions") if args.len() == 2 => {
            println!(
                "Revoked {} sessions",
                store.revoke_all(args[1].clone()).await?
            );
            Ok(())
        }
        _ => {
            eprintln!(
                "serve | provision-test USER HANDLE SPACE SLUG TITLE | issue-test-session USER | revoke-sessions USER | backup ABS_PATH | restore ABS_PATH"
            );
            Err(Failure::INVALID)
        }
    }
}
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut sig = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("signal handler");
        tokio::select! {_=tokio::signal::ctrl_c()=>{},_=sig.recv()=>{}}
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
