use crate::models::{AppError, AppErrorCode, AppResult, SshHostEntry};
use ssh2_config::{ParseRule, SshConfig};
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

pub fn default_ssh_config_path() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".ssh").join("config"))
}

pub fn discover_ssh_hosts() -> AppResult<Vec<SshHostEntry>> {
    let Some(path) = default_ssh_config_path() else {
        return Ok(Vec::new());
    };
    if !path.exists() {
        return Ok(Vec::new());
    }
    let home_dir = dirs::home_dir();
    parse_ssh_config_file(&path, home_dir.as_deref())
}

pub fn parse_ssh_config_file(
    path: &Path,
    home_dir: Option<&Path>,
) -> AppResult<Vec<SshHostEntry>> {
    let file = File::open(path).map_err(|e| {
        AppError::new(
            AppErrorCode::OperationFailed,
            format!("Failed to open {}: {e}", path.display()),
            false,
        )
    })?;
    let mut reader = BufReader::new(file);
    let mut builder = SshConfig::default();
    if let Some(home) = home_dir {
        builder = builder.home_dir(home);
    }
    let parsed = builder
        .parse(&mut reader, ParseRule::ALLOW_UNKNOWN_FIELDS)
        .map_err(|e| {
            AppError::new(
                AppErrorCode::OperationFailed,
                format!("Failed to parse SSH config: {e}"),
                false,
            )
        })?;

    let mut entries = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for host in parsed.get_hosts() {
        for clause in &host.pattern {
            if clause.negated {
                continue;
            }
            let alias = clause.pattern.trim();
            if alias.is_empty() || alias.contains('*') || alias.contains('?') {
                continue;
            }
            if !seen.insert(alias.to_string()) {
                continue;
            }

            let params = parsed.query(alias);
            let host_name = params
                .host_name
                .clone()
                .unwrap_or_else(|| alias.to_string());
            let user = params
                .user
                .clone()
                .or_else(|| std::env::var("USER").ok())
                .unwrap_or_else(|| "root".to_string());
            let port = params.port.unwrap_or(22);
            let identity_file = params
                .identity_file
                .as_ref()
                .and_then(|files| files.first())
                .map(|p| p.to_string_lossy().to_string());
            let proxy_jump = params
                .proxy_jump
                .as_ref()
                .filter(|jumps| !jumps.is_empty())
                .map(|jumps| jumps.join(","));

            entries.push(SshHostEntry {
                alias: alias.to_string(),
                host_name,
                user,
                port,
                identity_file,
                proxy_jump,
            });
        }
    }

    Ok(entries)
}

pub fn resolve_ssh_host_params(
    alias: &str,
    path: Option<&Path>,
    home_dir: Option<&Path>,
) -> Option<ssh2_config::HostParams> {
    let config_path = path
        .map(PathBuf::from)
        .or_else(default_ssh_config_path)?;
    if !config_path.exists() {
        return None;
    }
    let file = File::open(&config_path).ok()?;
    let mut reader = BufReader::new(file);
    let mut builder = SshConfig::default();
    if let Some(home) = home_dir {
        builder = builder.home_dir(home);
    } else if let Some(home) = dirs::home_dir() {
        builder = builder.home_dir(home);
    }
    let parsed = builder
        .parse(&mut reader, ParseRule::ALLOW_UNKNOWN_FIELDS)
        .ok()?;
    Some(parsed.query(alias))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn parses_hosts_proxy_jump_and_skips_wildcards() {
        let dir = tempdir().expect("tempdir");
        let cfg_path = dir.path().join("config");
        let mut f = File::create(&cfg_path).expect("create");
        writeln!(
            f,
            r#"
Host prod-eu
  HostName 10.24.10.14
  User deploy
  Port 2222
  IdentityFile ~/.ssh/id_ed25519
  ProxyJump bastion.example.net

Host *
  ServerAliveInterval 60
"#
        )
        .expect("write");

        let hosts = parse_ssh_config_file(&cfg_path, Some(dir.path())).expect("parse");
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].alias, "prod-eu");
        assert_eq!(hosts[0].host_name, "10.24.10.14");
        assert_eq!(hosts[0].user, "deploy");
        assert_eq!(hosts[0].port, 2222);
        assert_eq!(hosts[0].proxy_jump.as_deref(), Some("bastion.example.net"));
        assert!(hosts[0]
            .identity_file
            .as_deref()
            .unwrap_or_default()
            .ends_with(".ssh/id_ed25519"));
    }
}
