use serde::Deserialize;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

#[derive(Deserialize)]
pub(crate) struct GuideDownload {
    pub(crate) name: String,
    pub(crate) content: String,
}

pub(crate) fn file_stem(name: &str) -> Result<&str, String> {
    let stem = name.strip_suffix(".build").unwrap_or(name);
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
        return Err(format!("다운로드할 수 없는 파일 이름입니다: {name}"));
    }
    Ok(stem)
}

pub(crate) fn write_downloads(
    directory: &Path,
    files: &[GuideDownload],
) -> Result<Vec<PathBuf>, String> {
    if files.is_empty() {
        return Err("내보낼 가이드가 없습니다.".into());
    }
    for file in files {
        file_stem(&file.name)?;
        let guide: serde_json::Value =
            serde_json::from_str(&file.content).map_err(|e| e.to_string())?;
        if guide
            .get("name")
            .and_then(|v| v.as_str())
            .is_none_or(|s| s.trim().is_empty())
        {
            return Err("공식 .build 가이드에는 이름이 필요합니다.".into());
        }
    }
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let mut created = Vec::with_capacity(files.len());
    let result = (|| -> io::Result<()> {
        for file in files {
            let stem = file.name.strip_suffix(".build").unwrap_or(&file.name);
            for number in 1usize.. {
                let name = if number == 1 {
                    format!("{stem}.build")
                } else {
                    format!("{stem} ({number}).build")
                };
                let path = directory.join(name);
                match OpenOptions::new().write(true).create_new(true).open(&path) {
                    Ok(mut output) => {
                        created.push(path);
                        output.write_all(file.content.as_bytes())?;
                        output.flush()?;
                        break;
                    }
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(e) => return Err(e),
                }
            }
        }
        Ok(())
    })();
    if let Err(e) = result {
        for path in &created {
            let _ = fs::remove_file(path);
        }
        return Err(e.to_string());
    }
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn guide(name: &str) -> GuideDownload {
        GuideDownload {
            name: name.into(),
            content: r#"{"name":"레인저","skills":[]}"#.into(),
        }
    }

    #[test]
    fn writes_batch_without_overwriting_and_validates_all_names_first() {
        let mut id = [0u8; 8];
        getrandom::fill(&mut id).unwrap();
        let dir =
            std::env::temp_dir().join(format!("wl-build-export-{:x}", u64::from_le_bytes(id)));
        fs::create_dir(&dir).unwrap();
        let previous = dir.join("레인저.build");
        fs::write(&previous, "original").unwrap();
        assert!(write_downloads(&dir, &[guide("valid"), guide("../other")]).is_err());
        assert!(!dir.join("valid.build").exists());
        for name in [
            "C:\\tmp\\bad",
            "con.build",
            "COM3.txt.build",
            ".build",
            "a:b",
            "end.",
        ] {
            assert!(file_stem(name).is_err(), "{name}");
        }
        let paths = write_downloads(&dir, &[guide("레인저.build"), guide("레인저")]).unwrap();
        assert_eq!(
            paths,
            [dir.join("레인저 (2).build"), dir.join("레인저 (3).build")]
        );
        assert_eq!(fs::read_to_string(previous).unwrap(), "original");
        assert_eq!(fs::read_to_string(&paths[1]).unwrap(), guide("").content);
        fs::remove_dir_all(dir).unwrap();
    }
}
