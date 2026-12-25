use crate::{
    error::{Failure, Result},
    model::*,
    store::{Principal, SessionInfo, Store, hash, random_token, valid_token},
};
use axum::{
    Json, Router,
    body::{Body, Bytes, to_bytes},
    extract::{
        DefaultBodyLimit, Path, Query, Request, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    io::Cursor,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

const COOKIE: &str = "__Host-spyder_session";
const MAX_UPLOAD: usize = 2_097_152;
#[derive(Clone)]
pub struct StateData {
    pub store: Store,
    host: String,
    origin: String,
    cookie_name: String,
    web_accounts: bool,
    runtime: Arc<Runtime>,
}
struct Runtime {
    slots: Arc<Semaphore>,
    // Global token bucket; no trust in client-provided forwarding headers.
    bucket: Mutex<(Instant, f64)>,
    writes: Mutex<(Instant, f64)>,
    credentials: Mutex<(Instant, f64)>,
    accounts: Mutex<HashMap<String, (Instant, f64)>>,
    images: Arc<Semaphore>,
    boot_id: String,
    requests: AtomicU64,
    errors: AtomicU64,
    limited: AtomicU64,
}
fn rate(bucket: &Mutex<(Instant, f64)>, rate: f64, burst: f64) -> bool {
    let Ok(mut bucket) = bucket.lock() else {
        return false;
    };
    let current = Instant::now();
    let elapsed = current.saturating_duration_since(bucket.0).as_secs_f64();
    bucket.0 = current;
    bucket.1 = (bucket.1 + elapsed * rate).min(burst);
    if bucket.1 < 1.0 {
        return false;
    }
    bucket.1 -= 1.0;
    true
}
impl StateData {
    pub fn new(store: Store, host: String, origin: String) -> Self {
        Self {
            store,
            host,
            origin,
            cookie_name: COOKIE.into(),
            web_accounts: false,
            runtime: Arc::new(Runtime {
                slots: Arc::new(Semaphore::new(24)),
                bucket: Mutex::new((Instant::now(), 240.0)),
                writes: Mutex::new((Instant::now(), 40.0)),
                credentials: Mutex::new((Instant::now(), 24.0)),
                accounts: Mutex::new(HashMap::new()),
                images: Arc::new(Semaphore::new(2)),
                boot_id: random_token(),
                requests: AtomicU64::new(0),
                errors: AtomicU64::new(0),
                limited: AtomicU64::new(0),
            }),
        }
    }

    /// Enable the isolated browser pilot at one explicit public origin. API Host
    /// validation still targets the configured loopback backend listener.
    pub fn with_web_accounts(mut self, origin: String) -> Result<Self> {
        if let Some(port) = origin
            .strip_prefix("http://127.0.0.1:")
            .or_else(|| origin.strip_prefix("http://localhost:"))
        {
            let n: u16 = port.parse().map_err(|_| Failure::INVALID)?;
            if n == 0 || n == 80 || n.to_string() != port {
                return Err(Failure::INVALID);
            }
            self.cookie_name = format!("spyder_local_session_{n}");
        } else {
            let host = origin.strip_prefix("https://").ok_or(Failure::INVALID)?;
            if !host.contains('.') || host.len() > 253 || !host.split('.').all(label) {
                return Err(Failure::INVALID);
            }
            self.cookie_name = COOKIE.to_owned();
        }
        self.origin = origin;
        self.web_accounts = true;
        Ok(self)
    }
    pub(crate) fn origin(&self) -> &str {
        &self.origin
    }
    pub(crate) fn native_enabled(&self) -> bool {
        self.origin == "https://id.spyder.ac"
            && std::env::var("SPYDER_NATIVE_ENABLED").as_deref() == Ok("1")
    }
    pub(crate) fn login_budget(&self) -> Result<()> {
        if !rate(&self.runtime.credentials, 1.0, 24.0) {
            return Err(Failure::LIMIT);
        }
        Ok(())
    }
    pub(crate) fn login_origin(&self, h: &HeaderMap) -> Result<()> {
        if one_header(h, "origin") != Some(self.origin.as_str()) {
            return Err(Failure::FORBIDDEN);
        }
        self.login_budget()
    }
    pub(crate) fn set_cookie(&self, token: &str, ttl: i64) -> Result<HeaderValue> {
        let scope = if self.cookie_name == COOKIE {
            "Path=/; Secure"
        } else {
            "Path=/v1"
        };
        HeaderValue::from_str(&format!(
            "{}={token}; {scope}; HttpOnly; SameSite=Strict; Max-Age={ttl}",
            self.cookie_name
        ))
        .map_err(|_| Failure::INTERNAL)
    }
}
fn account_rate(r: &Runtime, id: &str) -> bool {
    let Ok(mut buckets) = r.accounts.lock() else {
        return false;
    };
    let current = Instant::now();
    buckets
        .retain(|_, (seen, _)| current.saturating_duration_since(*seen) < Duration::from_secs(180));
    if buckets.len() >= 1024 && !buckets.contains_key(id) {
        return false;
    }
    let (seen, tokens) = buckets.entry(id.to_owned()).or_insert((current, 48.0));
    *tokens = (*tokens + current.saturating_duration_since(*seen).as_secs_f64() * 12.0).min(48.0);
    *seen = current;
    if *tokens < 1.0 {
        return false;
    }
    *tokens -= 1.0;
    true
}
pub(crate) fn one_header<'a>(head: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let mut all = head.get_all(name).iter();
    let value = all.next()?.to_str().ok()?;
    if all.next().is_some() {
        None
    } else {
        Some(value)
    }
}
pub(crate) fn cookie(s: &StateData, head: &HeaderMap) -> Result<Option<String>> {
    let mut found = None;
    for field in head.get_all(header::COOKIE) {
        for part in field
            .to_str()
            .map_err(|_| Failure::UNAUTHORIZED)?
            .split(';')
        {
            if let Some((k, v)) = part.trim().split_once('=')
                && k == s.cookie_name
            {
                if found.is_some() || !valid_token(v) {
                    return Err(Failure::UNAUTHORIZED);
                }
                found = Some(v.to_owned());
            }
        }
    }
    Ok(found)
}
pub(crate) async fn auth(s: &StateData, h: &HeaderMap, write: bool) -> Result<(Principal, String)> {
    let web = cookie(s, h)?;
    let native = one_header(h, "authorization").and_then(|v| v.strip_prefix("Bearer "));
    if h.contains_key("authorization") && native.is_none() {
        return Err(Failure::UNAUTHORIZED);
    }
    let is_native = native.is_some();
    let token = if let Some(token) = native {
        if web.is_some()
            || !s.native_enabled()
            || h.contains_key("origin")
            || one_header(h, "x-spyder-client") != Some("ios")
            || !valid_token(token)
        {
            return Err(Failure::UNAUTHORIZED);
        }
        token.to_owned()
    } else {
        web.ok_or(Failure::UNAUTHORIZED)?
    };

    let p = s.store.principal(token.clone()).await?;
    if is_native {
        let th = hash(&token);
        let ok=s.store.run(move|c| Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM identity_sessions WHERE token_hash=?1 AND channel='native')",[th],|r|r.get::<_,bool>(0))?)).await?;
        if !ok {
            return Err(Failure::UNAUTHORIZED);
        }
    } else {
        let th = hash(&token);
        if s.store.run(move|c|Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM identity_sessions WHERE token_hash=?1 AND channel='native')",[th],|r|r.get::<_,bool>(0))?)).await?{return Err(Failure::UNAUTHORIZED);}
    }
    if write
        && ((!is_native && one_header(h, "origin") != Some(s.origin.as_str()))
            || !one_header(h, "x-csrf-token").is_some_and(|c| Store::verify_csrf(&p, &token, c)))
    {
        return Err(Failure::FORBIDDEN);
    }
    if !account_rate(&s.runtime, &p.user_id) {
        return Err(Failure::LIMIT);
    }
    Ok((p, token))
}
pub(crate) fn decode<T>(body: std::result::Result<Json<T>, JsonRejection>) -> Result<T> {
    body.map(|j| j.0).map_err(|e| match e.status() {
        StatusCode::PAYLOAD_TOO_LARGE => Failure(StatusCode::PAYLOAD_TOO_LARGE, "too_large"),
        StatusCode::UNSUPPORTED_MEDIA_TYPE => {
            Failure(StatusCode::UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type")
        }
        _ => Failure::INVALID,
    })
}
pub(crate) fn space_id(s: String) -> Result<String> {
    if id(&s) {
        Ok(s)
    } else {
        Err(Failure::UNAVAILABLE)
    }
}
fn etag(v: i64) -> String {
    format!("\"v{v}\"")
}
fn version(h: &HeaderMap) -> Result<i64> {
    if !h.contains_key(header::IF_MATCH) {
        return Err(Failure::PRECONDITION);
    }
    let v = one_header(h, "if-match")
        .and_then(|s| s.strip_prefix("\"v"))
        .and_then(|s| s.strip_suffix('"'))
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|n| *n > 0)
        .ok_or(Failure::INVALID)?;
    if one_header(h, "if-match") != Some(etag(v).as_str()) {
        return Err(Failure::INVALID);
    }
    Ok(v)
}
fn draft_response(d: Draft) -> Response {
    let tag = etag(d.version);
    ([(header::ETAG, tag)], Json(d)).into_response()
}
pub fn router(state: StateData) -> Router {
    let routes = if state.web_accounts {
        crate::accounts::routes()
            .merge(crate::universal::routes())
            .merge(crate::providers::routes())
    } else {
        Router::new()
    };
    routes
        .route(
            "/health/live",
            get(|| async { Json(json!({"status":"ok"})) }),
        )
        .route("/health/ready", get(ready))
        .route("/health/metrics", get(metrics))
        .route("/v1/session", get(session))
        .route("/v1/spaces", get(spaces).post(crate::spaces::create))
        .route("/v1/spaces/{id}/members", get(crate::spaces::members))
        .route(
            "/v1/spaces/{id}/members/{handle}",
            axum::routing::put(crate::spaces::grant).delete(crate::spaces::revoke),
        )
        .route("/v1/spaces/{id}/unpublish", post(crate::spaces::unpublish))
        .route("/v1/public/{handle}", get(published))
        .route("/v1/public/{handle}/spaces", get(crate::spaces::directory))
        .route("/v1/spaces/{id}/archive", post(crate::spaces::archive))
        .route("/v1/spaces/{id}/restore", post(crate::spaces::restore))
        .route("/v1/spaces/{id}/draft", get(draft).put(save))
        .route("/v1/spaces/{id}/publish", post(publish))
        .route(
            "/v1/media",
            post(upload).layer(DefaultBodyLimit::max(MAX_UPLOAD)),
        )
        .route("/v1/media/{id}", get(media).delete(delete_media))
        .route(
            "/v1/spaces/{id}/assets",
            post(studio_upload).layer(DefaultBodyLimit::max(MAX_UPLOAD)),
        )
        .route("/v1/spaces/{id}/assets/{assetId}", get(studio_private))
        .route(
            "/v1/public/{handle}/{slug}/assets/{assetId}",
            get(studio_public),
        )
        .route(
            "/v1/spaces/{id}/cards",
            get(crate::cards::list).post(crate::cards::create),
        )
        .route(
            "/v1/spaces/{id}/cards/{cardId}",
            axum::routing::delete(crate::cards::revoke),
        )
        .route("/v1/public/cards/{cardId}", get(crate::cards::resolve))
        .route(
            "/v1/signatures",
            get(crate::signatures::list).post(crate::signatures::prepare),
        )
        .route(
            "/v1/signatures/{receiptId}/complete",
            post(crate::signatures::complete),
        )
        .route(
            "/v1/signatures/{receiptId}",
            axum::routing::delete(crate::signatures::revoke),
        )
        .route(
            "/v1/public/signatures/{receiptId}",
            get(crate::signatures::public),
        )
        .route(
            "/v1/signature/requests",
            get(crate::signatures::requests).post(crate::signatures::request_create),
        )
        .route(
            "/v1/signature/requests/{requestId}",
            axum::routing::delete(crate::signatures::request_close),
        )
        .fallback(|| async { Failure::UNAVAILABLE })
        .method_not_allowed_fallback(|| async {
            Failure(StatusCode::METHOD_NOT_ALLOWED, "method_not_allowed")
        })
        .layer(DefaultBodyLimit::max(131_072))
        // Outer body and CPU limits, with bounded simultaneous requests.
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state)
}
async fn guard(State(s): State<StateData>, req: Request, next: Next) -> Response {
    let start = Instant::now();
    let r = &s.runtime;
    let seq = r.requests.fetch_add(1, Ordering::Relaxed);
    let request_id = format!("{}-{seq}", &r.boot_id[..16]);
    let health = req.uri().path().starts_with("/health/");
    let read = req.method() == Method::GET || req.method() == Method::HEAD;
    let permit: std::result::Result<OwnedSemaphorePermit, _> = r.slots.clone().try_acquire_owned();
    let mut response = if one_header(req.headers(), "host") != Some(s.host.as_str()) {
        Failure(StatusCode::MISDIRECTED_REQUEST, "unavailable").into_response()
    } else if health && !read {
        Failure(StatusCode::METHOD_NOT_ALLOWED, "method_not_allowed").into_response()
    } else if !rate(&r.bucket, 120.0, 240.0)
        || (!read && !rate(&r.writes, 20.0, 40.0))
        || permit.is_err()
    {
        Failure::LIMIT.into_response()
    } else {
        // Limit time and size on the request body before a transaction begins.
        // A started DB transaction is never detached by a request timeout.
        if read {
            next.run(req).await
        } else {
            let max = if req.uri().path() == "/v1/media"
                || (req.uri().path().starts_with("/v1/spaces/")
                    && req.uri().path().ends_with("/assets"))
            {
                MAX_UPLOAD
            } else if req.uri().path().starts_with("/v1/spaces/")
                && req.uri().path().ends_with("/draft")
                || req.uri().path() == "/v1/identity/passkey/register/finish"
                || req.uri().path() == "/v1/identity/passkey/auth/finish"
            {
                131_072
            } else {
                16_384
            };
            let (parts, body) = req.into_parts();
            match tokio::time::timeout(Duration::from_secs(8), to_bytes(body, max)).await {
                Err(_) => Failure(StatusCode::REQUEST_TIMEOUT, "body_timeout").into_response(),
                Ok(Err(_)) => Failure(StatusCode::PAYLOAD_TOO_LARGE, "too_large").into_response(),
                Ok(Ok(body)) => next.run(Request::from_parts(parts, Body::from(body))).await,
            }
        }
    };
    drop(permit);
    // Keep framework-level parsing failures inside the same stable error envelope.
    let status = response.status();
    if (status.is_client_error() || status.is_server_error())
        && !response
            .headers()
            .get(header::CONTENT_TYPE)
            .is_some_and(|v| v.as_bytes().starts_with(b"application/json"))
    {
        let code = if status == StatusCode::NOT_FOUND {
            "unavailable"
        } else if status.is_server_error() {
            "service_unavailable"
        } else {
            "invalid"
        };
        response = Failure(status, code).into_response();
    }
    let headers = response.headers_mut();
    headers.insert(
        "x-request-id",
        HeaderValue::from_str(&request_id).expect("generated ASCII request ID"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'; sandbox"),
    );
    headers.insert(
        "cross-origin-resource-policy",
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        "x-robots-tag",
        HeaderValue::from_static("noindex, nofollow"),
    );
    if response.status().is_server_error() {
        r.errors.fetch_add(1, Ordering::Relaxed);
    }
    if response.status() == StatusCode::TOO_MANY_REQUESTS {
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
        r.limited.fetch_add(1, Ordering::Relaxed);
    }
    // Deliberately omit path, query, headers, body, token, client addresses.
    if response.status().is_server_error() {
        eprintln!(
            "runtime request id={} status={} elapsed_ms={}",
            request_id,
            response.status().as_u16(),
            start.elapsed().as_millis()
        );
    }
    response
}
async fn ready(State(s): State<StateData>) -> Result<Json<serde_json::Value>> {
    s.store.ready().await?;
    Ok(Json(json!({"status":"ok"})))
}
async fn metrics(State(s): State<StateData>) -> Json<serde_json::Value> {
    let r = &s.runtime;
    Json(json!({
       "requests":r.requests.load(Ordering::Relaxed),"serverErrors":r.errors.load(Ordering::Relaxed),
       "rateLimited":r.limited.load(Ordering::Relaxed),"active":24-r.slots.available_permits()
    }))
}
async fn session(State(s): State<StateData>, h: HeaderMap) -> Result<Json<SessionInfo>> {
    let (p, token) = auth(&s, &h, false).await?;
    let csrf_token = Store::csrf(&p, &token);
    Ok(Json(SessionInfo {
        user_id: p.user_id,
        handle: p.handle,
        csrf_token,
    }))
}
async fn spaces(State(s): State<StateData>, h: HeaderMap) -> Result<Json<Vec<SpaceSummary>>> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(Json(s.store.spaces(p).await?))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PublicQuery {
    space: Option<String>,
}
async fn published(
    State(s): State<StateData>,
    Path(h): Path<String>,
    q: std::result::Result<Query<PublicQuery>, QueryRejection>,
) -> Result<Json<PublicSpace>> {
    let Query(q) = q.map_err(|_| Failure::UNAVAILABLE)?;
    Ok(Json(s.store.published(h, q.space).await?))
}
async fn draft(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Response> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(draft_response(s.store.draft(p, space_id(id)?).await?))
}
async fn save(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
    b: std::result::Result<Json<DraftInput>, JsonRejection>,
) -> Result<Response> {
    let (p, _) = auth(&s, &h, true).await?;
    Ok(draft_response(
        s.store
            .save(p, space_id(id)?, version(&h)?, decode(b)?)
            .await?,
    ))
}
async fn publish(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
    b: std::result::Result<Json<PublishInput>, JsonRejection>,
) -> Result<Json<Publication>> {
    let (p, _) = auth(&s, &h, true).await?;
    Ok(Json(
        s.store
            .publish(p, space_id(id)?, decode(b)?.expected_version)
            .await?,
    ))
}
// Decode and re-encode to a canonical PNG. Restrict formats, pixel count,
// output size and allocation. Never preserve metadata or original file names.
fn decode_image(bytes: &[u8]) -> Result<image::DynamicImage> {
    if bytes.is_empty() || bytes.len() > MAX_UPLOAD {
        return Err(Failure::INVALID);
    }
    let format = image::guess_format(bytes).map_err(|_| Failure::INVALID)?;
    if !matches!(
        format,
        image::ImageFormat::Png | image::ImageFormat::Jpeg | image::ImageFormat::WebP
    ) {
        return Err(Failure::INVALID);
    }
    let (w, h) = image::ImageReader::with_format(Cursor::new(bytes), format)
        .into_dimensions()
        .map_err(|_| Failure::INVALID)?;
    if w == 0 || h == 0 || w > 1600 || h > 1600 || u64::from(w) * u64::from(h) > 1_500_000 {
        return Err(Failure::INVALID);
    }
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(1600);
    limits.max_image_height = Some(1600);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().map_err(|_| Failure::INVALID)
}
pub fn canonical_image(bytes: &[u8]) -> Result<Vec<u8>> {
    let img = decode_image(bytes)?.into_rgba8();
    let mut out = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|_| Failure::INVALID)?;
    let out = out.into_inner();
    if out.len() > MAX_UPLOAD {
        return Err(Failure::INVALID);
    }
    Ok(out)
}
async fn upload(
    State(s): State<StateData>,
    h: HeaderMap,
    b: std::result::Result<Bytes, axum::extract::rejection::BytesRejection>,
) -> Result<impl IntoResponse> {
    let (p, _) = auth(&s, &h, true).await?;
    if one_header(&h, "content-type") != Some("application/octet-stream") {
        return Err(Failure(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
        ));
    }
    let b = b.map_err(|e| {
        if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
            Failure(StatusCode::PAYLOAD_TOO_LARGE, "too_large")
        } else {
            Failure::INVALID
        }
    })?;
    let permit = s
        .runtime
        .images
        .clone()
        .try_acquire_owned()
        .map_err(|_| Failure::LIMIT)?;
    let image = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        canonical_image(&b)
    })
    .await
    .map_err(|_| Failure::INTERNAL)??;
    let id = s.store.put_media(p, image).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id":id,"expiresIn":86400,"contentType":"image/png"})),
    ))
}
async fn media(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<Response> {
    let (p, _) = auth(&s, &h, false).await?;
    if !valid_token(&id) {
        return Err(Failure::UNAVAILABLE);
    }
    Ok((
        [
            (header::CONTENT_TYPE, "image/png"),
            (
                header::CONTENT_DISPOSITION,
                "inline; filename=\"image.png\"",
            ),
        ],
        s.store.media(p, id).await?,
    )
        .into_response())
}
async fn delete_media(
    State(s): State<StateData>,
    Path(id): Path<String>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let (p, _) = auth(&s, &h, true).await?;
    if !valid_token(&id) {
        return Err(Failure::UNAVAILABLE);
    }
    s.store.delete_media(p, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn studio_upload(
    State(s): State<StateData>,
    Path(space): Path<String>,
    h: HeaderMap,
    b: std::result::Result<Bytes, axum::extract::rejection::BytesRejection>,
) -> Result<impl IntoResponse> {
    let (p, _) = auth(&s, &h, true).await?;
    let space = space_id(space)?;
    if one_header(&h, "content-type") != Some("application/octet-stream") {
        return Err(Failure(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
        ));
    }
    // Recheck before and after decoding, including revoked editing permissions.
    let who = p.clone();
    let which = space.clone();
    s.store
        .run(move |c| {
            if !Store::permissions(c, &who, &which)?.1 {
                return Err(Failure::FORBIDDEN);
            }
            Ok(())
        })
        .await?;
    let b = b.map_err(|e| {
        if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
            Failure(StatusCode::PAYLOAD_TOO_LARGE, "too_large")
        } else {
            Failure::INVALID
        }
    })?;
    let permit = s
        .runtime
        .images
        .clone()
        .try_acquire_owned()
        .map_err(|_| Failure::LIMIT)?;
    let photo = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let image = decode_image(&b)?.into_rgb8();
        let mut bytes = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 86)
            .encode_image(&image)
            .map_err(|_| Failure::INVALID)?;
        if bytes.len() > MAX_UPLOAD {
            return Err(Failure::INVALID);
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| Failure::INTERNAL)??;
    let id = s.store.studio_upload(p, space, photo).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id":id,"contentType":"image/jpeg","stagedFor":86400})),
    ))
}
fn studio_response(bytes: Vec<u8>) -> Response {
    (
        [
            (header::CONTENT_TYPE, "image/jpeg"),
            (
                header::CONTENT_DISPOSITION,
                "inline; filename=\"photo.jpg\"",
            ),
        ],
        bytes,
    )
        .into_response()
}
async fn studio_private(
    State(s): State<StateData>,
    Path((space, id)): Path<(String, String)>,
    h: HeaderMap,
) -> Result<Response> {
    let (p, _) = auth(&s, &h, false).await?;
    Ok(studio_response(
        s.store.studio_private(p, space_id(space)?, id).await?,
    ))
}
async fn studio_public(
    State(s): State<StateData>,
    Path((handle, slug, id)): Path<(String, String, String)>,
) -> Result<Response> {
    Ok(studio_response(
        s.store.studio_public(handle, slug, id).await?,
    ))
}
