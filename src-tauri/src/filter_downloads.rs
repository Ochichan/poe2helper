use serde::Deserialize;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

const MAX_FILTER_BYTES: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
pub(crate) struct FilterDownload {
    name: String,
    content: String,
    #[serde(default)]
    target: Option<String>,
}

impl FilterDownload {
    pub(crate) fn is_poe2_dir_target(&self) -> bool {
        self.target.as_deref() == Some("poe2_dir")
    }
}

fn validated_name(name: &str) -> Result<&str, String> {
    if name.trim().is_empty() {
        return Err("파일 이름 선택이 취소되었습니다.".into());
    }
    if !name.to_ascii_lowercase().ends_with(".filter") {
        return Err("PoE 2 필터 파일명은 .filter로 끝나야 합니다.".into());
    }
    let stem = &name[..name.len() - ".filter".len()];
    let device = stem
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(
        device.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        device.strip_prefix(prefix).is_some_and(|n| {
            matches!(
                n,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    if stem.is_empty()
        || stem.starts_with('.')
        || stem.ends_with(['.', ' '])
        || reserved
        || stem
            .chars()
            .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
    {
        return Err(format!("다운로드할 수 없는 필터 파일 이름입니다: {name}"));
    }
    Ok(name)
}

fn validate_content(content: &str) -> Result<(), String> {
    let size = content.len();
    if size == 0 {
        return Err("빈 필터는 저장할 수 없습니다.".into());
    }
    if size > MAX_FILTER_BYTES {
        return Err(format!("필터 크기가 2 MiB 상한을 넘었습니다: {size}바이트"));
    }
    if !content.starts_with("# Wraeclast Ledger ")
        || !content
            .lines()
            .any(|line| matches!(line.trim(), "Show" | "Hide"))
    {
        return Err("레이클라스트 수첩에서 검증한 필터 문서가 아닙니다.".into());
    }
    Ok(())
}

fn write_download_inner(
    directory: &Path,
    request: &FilterDownload,
    create_dir: bool,
) -> Result<PathBuf, String> {
    let name = validated_name(&request.name)?;
    validate_content(&request.content)?;
    if create_dir {
        fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    } else if !directory.is_dir() {
        return Err(
            "PoE 2 설정 폴더를 찾지 못했습니다. 게임을 한 번 실행했거나 일반 [.filter 다운로드]를 이용해 주세요."
                .into(),
        );
    }
    let path = directory.join(name);
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|error| {
            if error.kind() == io::ErrorKind::AlreadyExists {
                format!("동일한 파일이 이미 있어 보존했습니다: {name}")
            } else {
                error.to_string()
            }
        })?;
    if let Err(error) = output
        .write_all(request.content.as_bytes())
        .and_then(|_| output.flush())
    {
        drop(output);
        let _ = fs::remove_file(&path);
        return Err(error.to_string());
    }
    Ok(path)
}

pub(crate) fn write_download(
    directory: &Path,
    request: &FilterDownload,
) -> Result<PathBuf, String> {
    write_download_inner(directory, request, true)
}

pub(crate) fn write_download_existing(
    directory: &Path,
    request: &FilterDownload,
) -> Result<PathBuf, String> {
    write_download_inner(directory, request, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(name: &str) -> FilterDownload {
        FilterDownload {
            name: name.into(),
            content: "# Wraeclast Ledger 1.0.4-1\nShow\n  Class == \"Currency\"\n".into(),
            target: None,
        }
    }

    #[test]
    fn writes_only_new_valid_filter_files_and_preserves_collisions() {
        let mut id = [0u8; 8];
        getrandom::fill(&mut id).unwrap();
        let dir =
            std::env::temp_dir().join(format!("wl-filter-export-{:x}", u64::from_le_bytes(id)));
        fs::create_dir(&dir).unwrap();
        let existing = dir.join("strict.filter");
        fs::write(&existing, "original").unwrap();

        assert!(write_download(&dir, &request("strict.filter"))
            .unwrap_err()
            .contains("이미"));
        assert_eq!(fs::read_to_string(&existing).unwrap(), "original");
        let created = write_download(&dir, &request("일반.filter")).unwrap();
        assert_eq!(created, dir.join("일반.filter"));
        assert!(fs::read_to_string(created).unwrap().contains("Show"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_cancelled_unsafe_oversized_and_unvalidated_requests() {
        let dir = std::env::temp_dir();
        for name in [
            "",
            "../bad.filter",
            "CON.filter",
            "COM¹.filter",
            "LPT².filter",
            "LPT³.filter",
            ".filter",
            "wrong.txt",
        ] {
            assert!(write_download(&dir, &request(name)).is_err(), "{name}");
        }
        let mut oversized = request("large.filter");
        oversized.content = format!(
            "# Wraeclast Ledger 1.0.4-1\nShow\n{}",
            "x".repeat(MAX_FILTER_BYTES)
        );
        assert!(write_download(&dir, &oversized)
            .unwrap_err()
            .contains("2 MiB"));
        let mut unvalidated = request("other.filter");
        unvalidated.content = "Show\n  Class Currency".into();
        assert!(write_download(&dir, &unvalidated).is_err());
    }

    #[test]
    fn write_download_existing_fails_without_creating_missing_directory() {
        let mut id = [0u8; 8];
        getrandom::fill(&mut id).unwrap();
        let missing = std::env::temp_dir().join(format!(
            "wl-filter-missing-poe2-{:x}",
            u64::from_le_bytes(id)
        ));
        assert!(!missing.exists());
        let err = write_download_existing(&missing, &request("poe2.filter")).unwrap_err();
        assert!(err.contains("찾지 못했습니다"));
        assert!(!missing.exists());
    }
}
