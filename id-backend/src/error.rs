use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
#[derive(Debug, Copy, Clone)]
pub struct Failure(pub StatusCode, pub &'static str);
pub type Result<T> = std::result::Result<T, Failure>;
impl Failure {
    pub const INTERNAL: Self = Self(StatusCode::SERVICE_UNAVAILABLE, "service_unavailable");
    pub const UNAVAILABLE: Self = Self(StatusCode::NOT_FOUND, "unavailable");
    pub const UNAUTHORIZED: Self = Self(StatusCode::UNAUTHORIZED, "unauthorized");
    pub const FORBIDDEN: Self = Self(StatusCode::FORBIDDEN, "forbidden");
    pub const INVALID: Self = Self(StatusCode::UNPROCESSABLE_ENTITY, "invalid");
    pub const CONFLICT: Self = Self(StatusCode::CONFLICT, "conflict");
    pub const STALE: Self = Self(StatusCode::PRECONDITION_FAILED, "conflict");
    pub const PRECONDITION: Self = Self(StatusCode::PRECONDITION_REQUIRED, "precondition_required");
    pub const LIMIT: Self = Self(StatusCode::TOO_MANY_REQUESTS, "rate_limited");
}
impl From<rusqlite::Error> for Failure {
    fn from(_: rusqlite::Error) -> Self {
        Self::INTERNAL
    }
}
impl From<serde_json::Error> for Failure {
    fn from(_: serde_json::Error) -> Self {
        Self::INTERNAL
    }
}
impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"code":self.1}))).into_response()
    }
}
