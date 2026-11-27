use crate::proto::dockview::v1::{ErrorCode as ProtoErrorCode, RequestMeta};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AppErrorCode {
    ConnectionFailed,
    AuthenticationFailed,
    CertificateInvalid,
    PermissionDenied,
    DockerUnavailable,
    AgentUnavailable,
    ResourceNotFound,
    OperationFailed,
    OperationTimeout,
    StreamInterrupted,
    InvalidRequest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: AppErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_id: Option<String>,
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<HashMap<String, serde_json::Value>>,
}

impl AppError {
    pub fn new(code: AppErrorCode, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            server_id: None,
            retryable,
            details: None,
        }
    }

    pub fn with_server(mut self, server_id: impl Into<String>) -> Self {
        self.server_id = Some(server_id.into());
        self
    }

    pub fn with_details(mut self, details: HashMap<String, serde_json::Value>) -> Self {
        if !details.is_empty() {
            self.details = Some(details);
        }
        self
    }

    pub fn invalid_request(message: impl Into<String>) -> Self {
        Self::new(AppErrorCode::InvalidRequest, message, false)
    }

    pub fn operation_failed(message: impl Into<String>, retryable: bool) -> Self {
        Self::new(AppErrorCode::OperationFailed, message, retryable)
    }

    pub fn certificate_invalid(message: impl Into<String>) -> Self {
        Self::new(AppErrorCode::CertificateInvalid, message, false)
    }

    pub fn agent_unavailable(server_id: &str, message: impl Into<String>) -> Self {
        Self::new(AppErrorCode::AgentUnavailable, message, true).with_server(server_id)
    }

    pub fn docker_unavailable(server_id: &str, message: impl Into<String>) -> Self {
        Self::new(AppErrorCode::DockerUnavailable, message, true).with_server(server_id)
    }

    pub fn from_proto_code(code: i32) -> AppErrorCode {
        match ProtoErrorCode::try_from(code).unwrap_or(ProtoErrorCode::Unspecified) {
            ProtoErrorCode::ConnectionFailed => AppErrorCode::ConnectionFailed,
            ProtoErrorCode::AuthenticationFailed => AppErrorCode::AuthenticationFailed,
            ProtoErrorCode::CertificateInvalid => AppErrorCode::CertificateInvalid,
            ProtoErrorCode::PermissionDenied => AppErrorCode::PermissionDenied,
            ProtoErrorCode::DockerUnavailable => AppErrorCode::DockerUnavailable,
            ProtoErrorCode::AgentUnavailable => AppErrorCode::AgentUnavailable,
            ProtoErrorCode::ResourceNotFound => AppErrorCode::ResourceNotFound,
            ProtoErrorCode::OperationFailed => AppErrorCode::OperationFailed,
            ProtoErrorCode::OperationTimeout => AppErrorCode::OperationTimeout,
            ProtoErrorCode::StreamInterrupted => AppErrorCode::StreamInterrupted,
            ProtoErrorCode::InvalidRequest => AppErrorCode::InvalidRequest,
            ProtoErrorCode::Unspecified => AppErrorCode::OperationFailed,
        }
    }

    pub fn from_tonic(status: tonic::Status, server_id: Option<&str>) -> Self {
        let msg = status.message().to_string();
        let lower = msg.to_ascii_lowercase();

        let (code, retryable) = match status.code() {
            tonic::Code::InvalidArgument => (AppErrorCode::InvalidRequest, false),
            tonic::Code::NotFound => (AppErrorCode::ResourceNotFound, false),
            tonic::Code::Unauthenticated => (AppErrorCode::AuthenticationFailed, false),
            tonic::Code::PermissionDenied => (AppErrorCode::PermissionDenied, false),
            tonic::Code::DeadlineExceeded => (AppErrorCode::OperationTimeout, true),
            tonic::Code::Unavailable => {
                if lower.contains("docker") {
                    (AppErrorCode::DockerUnavailable, true)
                } else {
                    (AppErrorCode::AgentUnavailable, true)
                }
            }
            tonic::Code::Cancelled | tonic::Code::Aborted => (AppErrorCode::StreamInterrupted, true),
            tonic::Code::ResourceExhausted => (AppErrorCode::OperationFailed, true),
            tonic::Code::Unimplemented => (AppErrorCode::OperationFailed, false),
            _ => {
                if lower.contains("docker") && lower.contains("unavailable") {
                    (AppErrorCode::DockerUnavailable, true)
                } else {
                    (AppErrorCode::OperationFailed, true)
                }
            }
        };

        let mut err = Self::new(code, msg, retryable);
        if let Some(sid) = server_id {
            err = err.with_server(sid);
        }
        err
    }
}

impl From<sqlx::Error> for AppError {
    fn from(err: sqlx::Error) -> Self {
        Self::operation_failed(format!("Database error: {err}"), false)
    }
}

impl From<crate::security::credentials::CredentialError> for AppError {
    fn from(err: crate::security::credentials::CredentialError) -> Self {
        Self::new(
            AppErrorCode::AuthenticationFailed,
            format!("Credential store error: {err}"),
            false,
        )
    }
}

pub fn new_request_meta() -> Option<RequestMeta> {
    Some(RequestMeta {
        request_id: uuid::Uuid::new_v4().to_string(),
        client_timestamp_unix_ms: chrono::Utc::now().timestamp_millis(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_tonic_status_to_app_error() {
        let docker_down = AppError::from_tonic(
            tonic::Status::unavailable("docker daemon unreachable"),
            Some("srv-1"),
        );
        assert_eq!(docker_down.code, AppErrorCode::DockerUnavailable);
        assert_eq!(docker_down.server_id.as_deref(), Some("srv-1"));
        assert!(docker_down.retryable);

        let agent_down =
            AppError::from_tonic(tonic::Status::unavailable("transport closed"), Some("srv-1"));
        assert_eq!(agent_down.code, AppErrorCode::AgentUnavailable);

        let unauth = AppError::from_tonic(tonic::Status::unauthenticated("bad cert"), None);
        assert_eq!(unauth.code, AppErrorCode::AuthenticationFailed);
        assert!(!unauth.retryable);

        let not_found = AppError::from_tonic(tonic::Status::not_found("missing container"), None);
        assert_eq!(not_found.code, AppErrorCode::ResourceNotFound);
    }
}
