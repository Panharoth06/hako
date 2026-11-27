use crate::models::{AppError, AppErrorCode, AppResult};
use crate::ssh::tunnel::SshSession;
use sha2::{Digest, Sha256};
use std::io::BufReader;
use std::path::{Path, PathBuf};

pub const REMOTE_AGENT_PATH: &str = "~/.cache/dockview/dockview-agent";
pub const EXPECTED_AGENT_VERSION: &str = "0.2.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteArch {
    Amd64,
    Arm64,
}

impl RemoteArch {
    pub fn from_uname(raw: &str) -> AppResult<Self> {
        match raw.trim() {
            "x86_64" | "amd64" => Ok(RemoteArch::Amd64),
            "aarch64" | "arm64" => Ok(RemoteArch::Arm64),
            other => Err(AppError::operation_failed(
                format!("Unsupported remote Linux architecture for dockview-agent: '{other}'"),
                false,
            )),
        }
    }

    pub fn resource_filename(self) -> &'static str {
        match self {
            RemoteArch::Amd64 => "dockview-agent-linux-amd64.xz",
            RemoteArch::Arm64 => "dockview-agent-linux-arm64.xz",
        }
    }
}

pub fn resolve_bundled_agent_xz(
    resource_dir: Option<&Path>,
    arch: RemoteArch,
) -> AppResult<PathBuf> {
    let filename = arch.resource_filename();
    let mut candidates = Vec::new();
    if let Some(dir) = resource_dir {
        candidates.push(dir.join(filename));
    }
    // Dev fallback relative to workspace root
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../agent/dist")
            .join(filename),
    );

    for path in candidates {
        if path.exists() {
            return Ok(path);
        }
    }

    Err(AppError::operation_failed(
        format!("Bundled agent archive '{filename}' not found (run `make agent-build` first)"),
        false,
    ))
}

pub fn decompress_xz_and_hash(xz_bytes: &[u8]) -> AppResult<(Vec<u8>, String)> {
    let mut reader = BufReader::new(xz_bytes);
    let mut raw = Vec::new();
    lzma_rs::xz_decompress(&mut reader, &mut raw).map_err(|e| {
        AppError::operation_failed(format!("Failed to decompress bundled agent .xz: {e}"), false)
    })?;
    let mut hasher = Sha256::new();
    hasher.update(&raw);
    let digest = hex::encode(hasher.finalize());
    Ok((raw, digest))
}

pub fn version_matches(output: &str, expected: &str) -> bool {
    output.contains(expected) && output.contains("dockview.v1")
}

pub async fn ensure_remote_agent(
    session: &SshSession,
    resource_dir: Option<&Path>,
) -> AppResult<String> {
    let probe = session
        .exec_capture(
            "uname -m && ( [ -x \"$HOME/.cache/dockview/dockview-agent\" ] && \"$HOME/.cache/dockview/dockview-agent\" --version || true )",
            None,
        )
        .await?;

    if probe.exit_code != 0 {
        let stderr = String::from_utf8_lossy(&probe.stderr);
        return Err(AppError::new(
            AppErrorCode::AgentUnavailable,
            format!("Remote host probe failed: {stderr}"),
            true,
        ));
    }

    let stdout = String::from_utf8_lossy(&probe.stdout);
    let mut lines = stdout.lines();
    let uname_line = lines.next().unwrap_or_default();
    let arch = RemoteArch::from_uname(uname_line)?;
    let version_line = lines.collect::<Vec<_>>().join(" ");

    if version_matches(&version_line, EXPECTED_AGENT_VERSION) {
        return Ok("\"$HOME/.cache/dockview/dockview-agent\" --stdio".to_string());
    }

    let xz_path = resolve_bundled_agent_xz(resource_dir, arch)?;
    let xz_bytes = std::fs::read(&xz_path).map_err(|e| {
        AppError::operation_failed(
            format!("Failed reading bundled agent archive {}: {e}", xz_path.display()),
            false,
        )
    })?;
    let (raw_binary, expected_sha256) = decompress_xz_and_hash(&xz_bytes)?;

    // Prefer streaming compressed .xz when remote `xz` is available, else stream raw decompressed bytes.
    let has_xz = session
        .exec_capture("command -v xz >/dev/null 2>&1", None)
        .await
        .map(|o| o.exit_code == 0)
        .unwrap_or(false);

    let (upload_cmd, payload): (String, Vec<u8>) = if has_xz {
        (
            format!(
                "mkdir -p \"$HOME/.cache/dockview\" && xz -dc > \"$HOME/.cache/dockview/dockview-agent.tmp\" && echo \"{expected_sha256}  $HOME/.cache/dockview/dockview-agent.tmp\" | sha256sum -c - >/dev/null && chmod 700 \"$HOME/.cache/dockview/dockview-agent.tmp\" && mv -f \"$HOME/.cache/dockview/dockview-agent.tmp\" \"$HOME/.cache/dockview/dockview-agent\""
            ),
            xz_bytes,
        )
    } else {
        (
            format!(
                "mkdir -p \"$HOME/.cache/dockview\" && cat > \"$HOME/.cache/dockview/dockview-agent.tmp\" && echo \"{expected_sha256}  $HOME/.cache/dockview/dockview-agent.tmp\" | sha256sum -c - >/dev/null && chmod 700 \"$HOME/.cache/dockview/dockview-agent.tmp\" && mv -f \"$HOME/.cache/dockview/dockview-agent.tmp\" \"$HOME/.cache/dockview/dockview-agent\""
            ),
            raw_binary,
        )
    };

    let upload_res = session.exec_capture(&upload_cmd, Some(&payload)).await?;
    if upload_res.exit_code != 0 {
        let stderr = String::from_utf8_lossy(&upload_res.stderr);
        return Err(AppError::new(
            AppErrorCode::AgentUnavailable,
            format!("SSH agent bootstrap failed: {stderr}"),
            true,
        ));
    }

    Ok("\"$HOME/.cache/dockview/dockview-agent\" --stdio".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_architectures_and_verifies_xz_decompression() {
        assert_eq!(RemoteArch::from_uname("x86_64\n").unwrap(), RemoteArch::Amd64);
        assert_eq!(RemoteArch::from_uname("aarch64").unwrap(), RemoteArch::Arm64);
        assert!(RemoteArch::from_uname("riscv64").is_err());

        assert!(version_matches("dockview-agent 0.2.0 (dockview.v1)", EXPECTED_AGENT_VERSION));
        assert!(!version_matches("dockview-agent 0.1.0 (dockview.v1)", EXPECTED_AGENT_VERSION));

        if let Ok(path) = resolve_bundled_agent_xz(None, RemoteArch::Amd64) {
            let bytes = std::fs::read(path).expect("read xz");
            let (raw, sha) = decompress_xz_and_hash(&bytes).expect("decompress");
            assert!(!raw.is_empty());
            assert_eq!(sha.len(), 64);
        }
    }
}
